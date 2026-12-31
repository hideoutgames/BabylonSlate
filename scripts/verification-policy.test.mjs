import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import {
  verificationPolicy,
  requiredVerifyJobs,
  unitPartJobs,
} from "./verification-policy.mjs";

test("workflow admission and required-check policy agree on every browser partition", async () => {
  const workflow = await readFile(
    new URL("../.github/workflows/verify.yml", import.meta.url),
    "utf8",
  );
  const matrix = /shard:\s*\[([^\]]+)\]/.exec(workflow);
  assert.ok(matrix, "Browser matrix is missing");
  const ids = matrix[1].split(",").map((value) => Number(value.trim()));
  const command = /--partition=\$\{\{\s*matrix.shard\s*\}\}\/(\d+)/.exec(
    workflow,
  );
  assert.ok(command, "Browser command must select the matrix partition");
  assert.equal(+command[1], verificationPolicy.e2eShards);
  assert.deepEqual(
    ids,
    Array.from({ length: verificationPolicy.e2eShards }, (_, i) => i + 1),
  );
  assert.deepEqual(requiredVerifyJobs, [
    "static",
    "unit-packages",
    "unit-editor-logic",
    "unit-editor-dom",
    "unit",
    ...ids.map((id) => `e2e (${id})`),
  ]);
  // Every check a ready pull request's run shows is waited for: a job has its id for a name, a matrix job one name
  // per value.
  const { jobs } = parse(workflow);
  const checks = Object.entries(jobs).flatMap(([id, job]) => {
    assert.equal(job.name, undefined, `${id} is named by its id`);
    const values = job.strategy?.matrix?.shard;
    return values ? values.map((value) => `${id} (${value})`) : [id];
  });
  assert.deepEqual([...requiredVerifyJobs].sort(), checks.sort());
});

const notDraft = "github.event_name != 'pull_request' || github.event.pull_request.draft == false";

test("the unit work runs as one job per part, and the required unit check passes only when every part did", async () => {
  const { jobs } = parse(
    await readFile(
      new URL("../.github/workflows/verify.yml", import.meta.url),
      "utf8",
    ),
  );
  assert.deepEqual(unitPartJobs, ["unit-packages", "unit-editor-logic", "unit-editor-dom"]);
  const commands = (job) => job.steps.map((step) => step.run).filter(Boolean);
  for (const part of verificationPolicy.unitParts) {
    const job = jobs[`unit-${part}`];
    assert.ok(job, `unit-${part} is a job`);
    // The parts start at once, with nothing before them that could skip one.
    assert.equal(job.needs, undefined, part);
    assert.equal(job.if, notDraft, part);
    assert.ok(commands(job).includes(`pnpm test:coverage --part=${part}`), `unit-${part} runs its part`);
  }
  // No job runs a part twice or the whole work besides, and each part's command is in one job only.
  const unitRuns = Object.values(jobs).flatMap(commands).filter((run) => run.startsWith("pnpm test:coverage"));
  assert.deepEqual(unitRuns.sort(), verificationPolicy.unitParts.map((part) => `pnpm test:coverage --part=${part}`).sort());
  // The split kept the compile-hold gate under hardware instancing: one job runs it.
  const instancing = Object.values(jobs)
    .flatMap((job) => job.steps)
    .filter((step) => step.env?.HAPTIC_GATE_INSTANCING !== undefined);
  assert.deepEqual(
    instancing.map((step) => [step.run, step.env.HAPTIC_GATE_INSTANCING, step.if]),
    [["pnpm test packages/render/src/compile-hold-acceptance.test.ts", "1", undefined]],
  );

  const gate = jobs.unit;
  assert.deepEqual(gate.needs, unitPartJobs);
  // Without always() GitHub skips a job whose needs failed or were cancelled, and a skipped required check counts as
  // passed. On a draft the parts skip by the same condition, so the gate skips with them, as every job does.
  assert.equal(gate.if, `always() && (${notDraft})`);
  for (const [name, job] of Object.entries(jobs))
    if (job !== gate) assert.equal(job.if, notDraft, name);
  // The decision is the script's alone: it gets every need's result and no step may pass in its place.
  const decide = gate.steps.filter((step) => step.run?.includes("verify-unit-gate"));
  assert.deepEqual(
    decide.map((step) => [step.run, step.env, step.if, step["continue-on-error"]]),
    [["node scripts/verify-unit-gate.mjs", { NEEDS: "${{ toJSON(needs) }}" }, undefined, undefined]],
  );
  assert.equal(gate.steps.at(-1), decide[0]);
  assert.ok(gate.steps.every((step) => step["continue-on-error"] === undefined));
  assert.equal(gate["continue-on-error"], undefined);
  // It needs no install: the runner's own Node runs it, so the check answers seconds after the last part.
  assert.ok(!gate.steps.some((step) => step.run === "pnpm install"));
});

const mergeCommand = [
  'git fetch --no-tags --quiet origin "+refs/heads/$BASE_REF:refs/remotes/origin/$BASE_REF"',
  'git show "refs/remotes/origin/$BASE_REF:scripts/merge-pr-base.mjs" > "$RUNNER_TEMP/merge-pr-base.mjs" || cp scripts/merge-pr-base.mjs "$RUNNER_TEMP/merge-pr-base.mjs"',
  'node "$RUNNER_TEMP/merge-pr-base.mjs"',
  "",
].join("\n");

test("every pull-request job tests the head merged with the base branch as it is when the job runs", async () => {
  const workflow = parse(
    await readFile(
      new URL("../.github/workflows/verify.yml", import.meta.url),
      "utf8",
    ),
  );
  assert.ok(Object.keys(workflow.jobs).length > 0);
  for (const [name, job] of Object.entries(workflow.jobs)) {
    const checkouts = job.steps.filter((step) =>
      step.uses?.startsWith("actions/checkout@"),
    );
    assert.equal(checkouts.length, 1, `${name} checks out once`);
    const [checkout, merge] = job.steps;
    assert.equal(checkout, checkouts[0], `${name} starts with the checkout`);
    // The head commit, never refs/pull/N/merge, which GitHub recomputes lazily;
    // a push to main still gets the pushed commit.
    assert.equal(
      checkout.with.ref,
      "${{ github.event.pull_request.head.sha || github.sha }}",
      name,
    );
    // The merge needs the history that joins the head to the base.
    assert.equal(checkout.with["fetch-depth"], 0, name);
    // The base branch's copy, so heads cut before the script existed still merge.
    assert.equal(merge.run, mergeCommand, name);
    assert.equal(merge.if, "github.event_name == 'pull_request'", name);
    assert.deepEqual(
      merge.env,
      {
        BASE_REF: "${{ github.base_ref }}",
        HEAD_SHA: "${{ github.event.pull_request.head.sha }}",
      },
      name,
    );
  }
});

const repoRoot = fileURLToPath(new URL("..", import.meta.url));

async function verifyWorkflow() {
  return parse(
    await readFile(
      new URL("../.github/workflows/verify.yml", import.meta.url),
      "utf8",
    ),
  );
}

test("the browser cache is keyed on the installed Playwright release, not the whole lockfile", async () => {
  const { steps } = (await verifyWorkflow()).jobs.e2e;
  const cache = steps.find((step) => step.with?.path === "~/.cache/ms-playwright");
  assert.ok(cache, "e2e restores the Playwright browser cache");
  const key = /^playwright-\$\{\{ runner\.os \}\}-\$\{\{ steps\.([\w-]+)\.outputs\.version \}\}$/.exec(
    cache.with.key,
  );
  assert.ok(key, `unexpected cache key ${cache.with.key}`);
  const version = steps.find((step) => step.id === key[1]);
  assert.ok(
    steps.indexOf(version) > steps.findIndex((step) => step.run === "pnpm install") &&
      steps.indexOf(version) < steps.indexOf(cache),
    "the version is read after install and before the cache is restored",
  );
  // The step writes one Node expression's value as its `version` output. Evaluate that expression with this Node,
  // without a POSIX shell (Windows hosts run the tooling suite too), and compare with the release that installs the
  // browsers.
  const step = /^echo "version=\$\(node -p "([^"]+)"\)" >> "\$GITHUB_OUTPUT"$/.exec(version.run.trim());
  assert.ok(step, `unexpected version step ${version.run}`);
  const reported = execFileSync(process.execPath, ["-p", step[1]], { cwd: repoRoot, encoding: "utf8" });
  const installed = createRequire(join(repoRoot, "package.json"))(
    "@playwright/test/package.json",
  ).version;
  assert.match(installed, /^\d+\.\d+\.\d+/);
  assert.equal(reported, `${installed}\n`);
});

test("the first browser shard checks its bundles' budgets after building them and before any browser test", async () => {
  const { steps } = (await verifyWorkflow()).jobs.e2e;
  const browser = steps.findIndex((step) => step.run?.startsWith("pnpm test:e2e "));
  const build = steps.findIndex((step) => step.run === "pnpm test:build");
  const budgets = steps.findIndex((step) => step.run?.startsWith("node scripts/bundle-report.mjs "));
  assert.ok(build >= 0 && build < budgets && budgets < browser, "build, budgets, then the browser tests");
  assert.equal(
    steps[budgets].run,
    'node scripts/bundle-report.mjs --budgets scripts/bundle-budgets-test-build.json apps/player/dist apps/editor/dist >> "$GITHUB_STEP_SUMMARY"',
  );
  // Only shard 1, and a failed build or budget skips its browser tests: neither step may run after a failure.
  for (const step of [steps[build], steps[budgets]]) assert.equal(step.if, "matrix.shard == 1", step.name);
  assert.equal(steps[browser].if, undefined);
  // The same build environment gives the same artifact identity, so the browser run reuses the build.
  assert.deepEqual(steps[build].env, steps[browser].env);
});

test("static restores ESLint's cache only for the same lockfile and saves it only from main", async () => {
  const { steps } = (await verifyWorkflow()).jobs.static;
  const lint = steps.findIndex((step) => step.run === "pnpm lint");
  const cacheStep = (action) =>
    steps.findIndex((step) => step.uses?.startsWith(`actions/cache/${action}@`) && step.with?.path === ".cache/eslint");
  const restore = cacheStep("restore");
  const save = cacheStep("save");
  assert.ok(restore >= 0 && restore < lint && lint < save, "restore, lint, then save");
  const lockfile = "${{ hashFiles('pnpm-lock.yaml') }}";
  for (const step of [steps[restore], steps[save]]) {
    // ESLint's per-file check covers the config but not plugin code, so a dependency change must miss.
    assert.ok(step.with.key.includes(lockfile), step.with.key);
    assert.ok(step.with.key.includes("${{ hashFiles('eslint.config.js') }}"), step.with.key);
  }
  assert.equal(steps[save].with.key, steps[restore].with.key);
  assert.equal(steps[restore].with["restore-keys"], `eslint-\${{ runner.os }}-${lockfile}-`);
  assert.equal(steps[save].if, "github.event_name == 'push'");
  // A fork's pull request reads no cached results from its own scope, which a workflow its author changed could fill.
  assert.equal(
    steps[restore].if,
    "github.event_name != 'pull_request' || github.event.pull_request.head.repo.full_name == github.repository",
  );
});

test("static restores tsc's build info before the workspace typecheck and saves it only from main", async () => {
  const { steps } = (await verifyWorkflow()).jobs.static;
  const typecheck = steps.findIndex((step) => step.run === "pnpm typecheck");
  // The directory scripts/typecheck-incremental.mjs writes build info to.
  const cacheStep = (action) =>
    steps.findIndex((step) => step.uses?.startsWith(`actions/cache/${action}@`) && step.with?.path === ".cache/typecheck");
  const restore = cacheStep("restore");
  const save = cacheStep("save");
  assert.ok(restore >= 0 && restore < typecheck && typecheck < save, "restore, typecheck, then save");
  assert.equal(steps[save].with.key, steps[restore].with.key);
  // A pull request never writes build info that later runs trust.
  assert.equal(steps[save].if, "github.event_name == 'push'");
  // Nor does a fork's pull request read build info from its own scope, which a workflow its author changed could fill.
  assert.equal(
    steps[restore].if,
    "github.event_name != 'pull_request' || github.event.pull_request.head.repo.full_name == github.repository",
  );
});

test("static and the e2e shards restore the documentation site before building it, and only main saves it", async () => {
  const { jobs } = await verifyWorkflow();
  const cacheStep = (steps, action) =>
    steps.findIndex((step) => step.uses?.startsWith(`actions/cache/${action}@`) && step.with?.path === "apps/docs/.vitepress/dist");
  for (const [job, build, saveIf] of [
    ["static", (step) => step.run === "pnpm --filter docs-site build", "github.event_name == 'push'"],
    ["e2e", (step) => step.run === "pnpm test:build", "github.event_name == 'push' && matrix.shard == 1"],
  ]) {
    const { steps } = jobs[job];
    const restore = cacheStep(steps, "restore");
    const save = cacheStep(steps, "save");
    const built = steps.findIndex(build);
    assert.ok(restore >= 0 && restore < built && built < save, `${job}: restore, build, then save`);
    assert.equal(steps[save].with.key, steps[restore].with.key);
    // Each base its own entries: a site built for another base would only be rebuilt.
    assert.ok(steps[restore].with.key.startsWith(job === "static" ? "docs-site-pages-" : "docs-site-test-"), steps[restore].with.key);
    assert.equal(steps[save].if, saveIf);
    assert.equal(
      steps[restore].if,
      "github.event_name != 'pull_request' || github.event.pull_request.head.repo.full_name == github.repository",
    );
  }
});

test("a browser shard's tests stop a minute before the job's time limit, so the report prints instead of the job being killed", async () => {
  const job = (await verifyWorkflow()).jobs.e2e;
  const deadline = job.steps.findIndex((step) => step.run?.includes("HAPTIC_TEST_DEADLINE_MS="));
  const browser = job.steps.findIndex((step) => step.run?.startsWith("pnpm test:e2e "));
  // Set early, so it counts from near the job's start, and before anything that starts Playwright.
  assert.equal(deadline, 2, "the deadline is set right after the checkout and merge");
  assert.ok(deadline < browser);
  const step = /^echo "HAPTIC_TEST_DEADLINE_MS=\$\(\( \(\$\(date \+%s\) \+ (\d+) \* 60 - (\d+)\) \* 1000 \)\)" >> "\$GITHUB_ENV"$/.exec(
    job.steps[deadline].run.trim(),
  );
  assert.ok(step, `unexpected deadline step ${job.steps[deadline].run}`);
  // The same limit as the job: a shorter one cuts passing runs, a longer one lets the job be killed without a report.
  assert.equal(+step[1], job["timeout-minutes"]);
  // Room for the set-up before this step, the report and the result upload, but never minutes of a passing run.
  assert.ok(+step[2] >= 30 && +step[2] <= 120, `${step[2]} seconds of margin`);
  assert.equal(job.steps[browser].env?.HAPTIC_TEST_DEADLINE_MS, undefined);
});
