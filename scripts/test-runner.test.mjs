import { test } from "node:test";
import assert from "node:assert/strict";
import {
  runStage,
  runTests,
  selectedUnitParts,
  toolingArguments,
  unitProfile,
} from "./test-runner.mjs";
import { resolveExecutionPlan } from "./execution-plan.mjs";
import { toolCli } from "./process-runner.mjs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { acquireResources } from "./resource-admission.mjs";
import { existsSync, writeFileSync } from "node:fs";
import { execFile, spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

/** The host file changes from `before` to `after` between resolving a plan and starting its command. */
const rejectsStalePlan = (before, after) => async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "runner policy change "));
  const config = join(directory, "resources.json");
  const marker = join(directory, "child-started");
  let lease;
  t.after(async () => {
    await lease?.release();
    await rm(directory, { recursive: true, force: true });
  });
  await writeFile(config, JSON.stringify({ version: 1, ...before }));
  const env = {
    HAPTIC_EXECUTION_POLICY: "local",
    HAPTIC_TEST_PROFILE: "fast",
    LOCALAPPDATA: directory,
    HAPTIC_LOCAL_RESOURCE_CONFIG: config,
  };
  lease = await acquireResources(
    { workers: 3, browsers: 1, memoryGiB: 6 },
    { directory, env, freeMemory: () => 16 * 1024 ** 3 },
  );
  await assert.rejects(
    runStage(
      "unit",
      process.execPath,
      () => {
        // Deterministically change the host after resolution, before admission.
        writeFileSync(
          config,
          JSON.stringify({ version: 1, ...after }),
        );
        return [
          "-e",
          "require('node:fs').writeFileSync(process.argv[1], 'started')",
          marker,
        ];
      },
      {
        env: {
          ...env,
          HAPTIC_TEST_LEASE: JSON.stringify({
            ticket: lease.ticket,
            token: lease.token,
          }),
        },
        capture: true,
      },
    ),
    /policy became more restrictive/,
  );
  assert.equal(existsSync(marker), false);
  // A leaked nested claim would prevent the parent from releasing.
  await lease.release();
  lease = null;
};

test(
  "a stricter host policy before launch rejects stale worker settings and releases the nested scope",
  rejectsStalePlan({ profile: "standard" }, { profile: "low-memory" }),
);

test(
  "fewer browser runs before launch reject the stale plan",
  rejectsStalePlan(
    { profile: "standard", maxJobs: 6, maxBrowsers: 2 },
    { profile: "standard", maxJobs: 6 },
  ),
);

test(
  "fewer jobs before launch reject the stale plan",
  rejectsStalePlan(
    { profile: "standard", maxJobs: 6 },
    { profile: "standard", maxJobs: 5 },
  ),
);

test("explicit Node and docs tests use the lighter unit workload", () => {
  assert.equal(unitProfile(["--project", "node", "packages/core"]), "unit");
  assert.equal(unitProfile(["--project=node", "packages/core"]), "unit");
  assert.equal(unitProfile(["apps/docs/src/sidebar.test.ts"]), "unit");
  assert.equal(unitProfile(["playwright.config.test.ts"]), "unit");
  assert.equal(unitProfile(["apps/editor/src/panel.test.tsx"]), "focused");
  assert.equal(unitProfile([]), "dom");
});

test("scoped lint and typecheck preserve the selected files and workspace", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "scoped lint "));
  const config = join(directory, "resources.json");
  const manager = join(directory, "package-manager.mjs");
  const originalManager = process.env.npm_execpath;
  let lease;
  t.after(async () => {
    if (originalManager === undefined) delete process.env.npm_execpath;
    else process.env.npm_execpath = originalManager;
    await lease?.release();
    await rm(directory, { recursive: true, force: true });
  });
  await writeFile(config, JSON.stringify({ version: 1, profile: "standard" }));
  await writeFile(manager, "console.log(JSON.stringify(process.argv.slice(2)));\n");
  const env = { HAPTIC_EXECUTION_POLICY: "local", HAPTIC_TEST_PROFILE: "shared", LOCALAPPDATA: directory, HAPTIC_LOCAL_RESOURCE_CONFIG: config };
  lease = await acquireResources(
    { workers: 3, browsers: 0, memoryGiB: 2 },
    { directory, env, freeMemory: () => 16 * 1024 ** 3 },
  );
  process.env.npm_execpath = manager;
  const options = { capture: true, env: { ...env, HAPTIC_TEST_LEASE: JSON.stringify({ ticket: lease.ticket, token: lease.token }) } };
  // Content-keyed, because a checkout resets modification times.
  const cache = ["--cache", "--cache-strategy", "content", "--cache-location", ".cache/eslint/"];
  const scoped = await runTests("lint", ["scripts/test-runner.mjs"], options);
  assert.deepEqual(JSON.parse(scoped.output), ["exec", "eslint", ...cache, "scripts/test-runner.mjs"]);
  const all = await runTests("lint", [], options);
  assert.deepEqual(JSON.parse(all.output), ["exec", "eslint", ...cache, "."]);
  const types = await runTests("typecheck", ["--filter", "editor", "--noEmit"], options);
  assert.deepEqual(JSON.parse(types.output), ["--workspace-concurrency=1", "--no-sort", "--filter", "editor", "--fail-if-no-match", "-r", "typecheck", "--noEmit"]);
  const equals = await runTests("typecheck", ["--filter=docs-site"], options);
  assert.deepEqual(JSON.parse(equals.output), ["--workspace-concurrency=1", "--no-sort", "--filter=docs-site", "--fail-if-no-match", "-r", "typecheck"]);
  await assert.rejects(runTests("typecheck", ["--filter"], options), /requires a workspace selector/);
});

const hostedContext = {
  HAPTIC_EXECUTION_POLICY: "hosted-ci",
  GITHUB_ACTIONS: "true",
  RUNNER_ENVIRONMENT: "github-hosted",
  GITHUB_RUN_ID: "123",
  GITHUB_REPOSITORY: "fixture/repo",
  RUNNER_OS: "Linux",
};

test("hosted CI typechecks four workspaces at once while builds keep their dependency order", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "hosted typecheck "));
  const manager = join(directory, "package-manager.mjs");
  const originalManager = process.env.npm_execpath;
  t.after(async () => {
    if (originalManager === undefined) delete process.env.npm_execpath;
    else process.env.npm_execpath = originalManager;
    await rm(directory, { recursive: true, force: true });
  });
  await writeFile(manager, "console.log(JSON.stringify(process.argv.slice(2)));\n");
  process.env.npm_execpath = manager;
  // A checkout without the restored ESLint cache, as on a cache miss.
  const options = { capture: true, cwd: directory, env: hostedContext };
  const types = await runTests("typecheck", [], options);
  assert.deepEqual(JSON.parse(types.output), ["--workspace-concurrency=4", "--no-sort", "-r", "typecheck"]);
  const builds = await runTests("build-all", [], options);
  assert.deepEqual(JSON.parse(builds.output), ["--workspace-concurrency=1", "-r", "build"]);
  // Linting threads share the content cache: workers read it and the main thread writes it.
  const cache = ["--cache", "--cache-strategy", "content", "--cache-location", ".cache/eslint/"];
  const cold = await runTests("lint", [], options);
  assert.deepEqual(JSON.parse(cold.output), ["exec", "eslint", ...cache, "--concurrency=4", "."]);
  // A restored cache leaves only changed files, which one thread lints sooner than workers start.
  await mkdir(join(directory, ".cache", "eslint"), { recursive: true });
  const warm = await runTests("lint", [], options);
  assert.deepEqual(JSON.parse(warm.output), ["exec", "eslint", ...cache, "."]);
});

test("hosted CI runs the tooling contract files four at once and local runs one at a time", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "tooling concurrency "));
  t.after(() => rm(directory, { recursive: true, force: true }));
  // Each file waits for the other to start, so only files that run at the same time pass.
  const files = ["first", "second"].map((name) => join(directory, `${name}.test.mjs`));
  for (const [index, file] of files.entries())
    await writeFile(
      file,
      `import { test } from "node:test";
import { existsSync, writeFileSync } from "node:fs";
test("meets the other file", async () => {
  writeFileSync(${JSON.stringify(`${file}.started`)}, "");
  const deadline = Date.now() + 10_000;
  while (!existsSync(${JSON.stringify(`${files[1 - index]}.started`)})) {
    if (Date.now() > deadline) throw new Error("the other file never started");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
});
`,
    );
  // The nested runner reports as a top-level run, not to this file's runner.
  await runTests("tooling", files, {
    capture: true,
    env: { ...hostedContext, NODE_TEST_CONTEXT: undefined },
  });
  const local = await resolveExecutionPlan("tooling", {
    HAPTIC_EXECUTION_POLICY: "local",
    LOCALAPPDATA: directory,
    HAPTIC_LOCAL_RESOURCE_CONFIG: join(directory, "missing.json"),
  });
  assert.deepEqual(toolingArguments([], local), ["--test", "--test-concurrency=1", "scripts/*.test.mjs"]);
});

/**
 * Runs the CLI as CI and developers start it, with the execution context in its own environment only, against a Vitest
 * that lists `files` as the editor's DOM tests and runs nothing. Returns each Vitest run it started, in order: its
 * arguments and whether it instrumented the packages.
 */
async function vitestRuns(directory, files, args, env) {
  const runs = join(directory, "runs.jsonl");
  const stub = join(directory, "vitest-stub.mjs");
  // Preloaded into every process the runner starts; only the Vitest CLI lists the fixture files and records its runs.
  await writeFile(
    stub,
    `import { appendFileSync, writeSync } from "node:fs";
if (process.argv[1] === ${JSON.stringify(toolCli("vitest"))}) {
  const args = process.argv.slice(2);
  if (args[0] === "list") writeSync(1, ${JSON.stringify(JSON.stringify(files.map((file) => ({ file }))))});
  else appendFileSync(${JSON.stringify(runs)}, JSON.stringify({ args, coverage: process.env.VITEST_COVERAGE }) + "\\n");
  process.exit(0);
}
`,
  );
  await rm(runs, { force: true });
  await promisify(execFile)(
    process.execPath,
    [fileURLToPath(new URL("./run-tests.mjs", import.meta.url)), ...args],
    {
      env: {
        ...process.env,
        NODE_TEST_CONTEXT: undefined,
        ...env,
        NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --import=${pathToFileURL(stub).href}`,
      },
    },
  );
  if (!existsSync(runs)) return [];
  return (await readFile(runs, "utf8"))
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
}

test("hosted CI runs the editor DOM files in one Vitest run and local runs restart every 50 files", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "editor-batches-"));
  let lease;
  t.after(async () => {
    await lease?.release();
    await rm(directory, { recursive: true, force: true });
  });
  // Sorted names, as the runner sorts the files it lists.
  const files = Array.from(
    { length: 103 },
    (_, index) => `apps/editor/src/file-${String(index).padStart(3, "0")}.test.tsx`,
  );
  const jsdomRuns = async (mode, env) =>
    (await vitestRuns(directory, files, [mode], env))
      .filter(({ args }) => args.includes("jsdom"))
      .map(({ args }) => args.filter((arg) => files.includes(arg)));
  // `pnpm test:coverage`, the whole unit work.
  assert.deepEqual(
    await jsdomRuns("coverage", { ...hostedContext, HAPTIC_TEST_LEASE: undefined }),
    [files],
  );
  // `pnpm test:editor-unit` under a reservation the runner nests its stages in.
  const config = join(directory, "resources.json");
  await writeFile(config, JSON.stringify({ version: 1, profile: "standard" }));
  const env = {
    HAPTIC_EXECUTION_POLICY: "local",
    HAPTIC_TEST_PROFILE: "shared",
    LOCALAPPDATA: directory,
    HAPTIC_LOCAL_RESOURCE_CONFIG: config,
  };
  lease = await acquireResources(
    { workers: 3, browsers: 0, memoryGiB: 2 },
    { directory, env, freeMemory: () => 16 * 1024 ** 3 },
  );
  assert.deepEqual(
    await jsdomRuns("editor", {
      ...env,
      HAPTIC_TEST_LEASE: JSON.stringify({ ticket: lease.ticket, token: lease.token }),
    }),
    [files.slice(0, 50), files.slice(50, 100), files.slice(100)],
  );
});

test("the parts of the unit work, each as its Verify job runs it, are together what pnpm test:coverage runs", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "unit-parts-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const files = ["apps/editor/src/first.test.tsx", "apps/editor/src/second.test.tsx"];
  const hosted = { ...hostedContext, HAPTIC_TEST_LEASE: undefined };
  // What the runner adds to every Vitest run of a hosted job.
  const run = (coverage, ...selection) => ({
    args: ["run", "--config", "vitest.workspace.ts", ...selection, "--maxWorkers=4", "--retry=0"],
    coverage,
  });
  // The packages instrumented and without the editor; the editor's tests uninstrumented, each of them once.
  const packages = [run("1", "--coverage")];
  const editorLogic = [run("0", "--project", "node", "apps/editor")];
  const editorDom = [run("0", "--project", "jsdom", ...files)];
  const part = (name) => vitestRuns(directory, files, ["coverage", `--part=${name}`], hosted);
  assert.deepEqual(await part("packages"), packages);
  assert.deepEqual(await part("editor-logic"), editorLogic);
  assert.deepEqual(await part("editor-dom"), editorDom);
  assert.deepEqual(await vitestRuns(directory, files, ["coverage"], hosted), [
    ...packages,
    ...editorLogic,
    ...editorDom,
  ]);
  // Anything that is not exactly one part would leave tests out of a job that reports success: nothing starts.
  for (const args of [
    ["--part=editor"],
    ["--part="],
    ["--part=packages", "--part=editor-dom"],
    ["--part=packages", "packages/core"],
    ["packages/core"],
  ]) {
    await assert.rejects(
      vitestRuns(directory, files, ["coverage", ...args], hosted),
      /coverage accepts only --part=<packages\|editor-logic\|editor-dom>/,
      args.join(" "),
    );
    assert.equal(existsSync(join(directory, "runs.jsonl")), false, args.join(" "));
  }
  assert.deepEqual(selectedUnitParts([]), ["packages", "editor-logic", "editor-dom"]);
});

test("a reader that closes early does not strand the stage's reservation", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "closed reader "));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const config = join(directory, "resources.json");
  const manager = join(directory, "package-manager.mjs");
  const closed = join(directory, "reader-closed");
  await writeFile(config, JSON.stringify({ version: 1, profile: "standard" }));
  // Like Vitest piped to `head`, the command outlives the reader.
  await writeFile(
    manager,
    `import { existsSync } from "node:fs";
while (!existsSync(${JSON.stringify(closed)}))
  await new Promise((resolve) => setTimeout(resolve, 10));
`,
  );
  const env = {
    HAPTIC_EXECUTION_POLICY: "local",
    HAPTIC_TEST_PROFILE: "shared",
    LOCALAPPDATA: directory,
    HAPTIC_LOCAL_RESOURCE_CONFIG: config,
  };
  const lease = await acquireResources(
    { workers: 3, browsers: 0, memoryGiB: 2 },
    { directory, env, freeMemory: () => 16 * 1024 ** 3 },
  );
  const child = spawn(
    process.execPath,
    [fileURLToPath(new URL("./run-tests.mjs", import.meta.url)), "lint"],
    {
      env: {
        ...process.env,
        ...env,
        npm_execpath: manager,
        HAPTIC_TEST_LEASE: JSON.stringify({
          ticket: lease.ticket,
          token: lease.token,
        }),
      },
      stdio: ["ignore", "pipe", "ignore"],
    },
  );
  child.stdout.once("data", () => child.stdout.destroy());
  // Only a closed pipe can fail the command's later progress writes.
  child.stdout.once("close", () => writeFileSync(closed, ""));
  await new Promise((resolve) => child.once("exit", resolve));
  // A stranded nested scope makes the owner's release fail.
  await lease.release();
});

test("one resolved policy reaches child worker settings regardless of local CI flags", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "runner lease "));
  let lease;
  t.after(async () => {
    await lease?.release();
    await rm(directory, { recursive: true, force: true });
  });
  const config = join(directory, "standard.json");
  const low = join(directory, "low.json");
  await writeFile(config, JSON.stringify({ version: 1, profile: "standard" }));
  await writeFile(low, JSON.stringify({ version: 1, profile: "low-memory" }));
  lease = await acquireResources(
    { workers: 3, browsers: 1, memoryGiB: 6 },
    {
      directory,
      env: { LOCALAPPDATA: directory, HAPTIC_LOCAL_RESOURCE_CONFIG: config },
      freeMemory: () => 16 * 1024 ** 3,
    },
  );
  for (const [env, expected] of [
    [{ HAPTIC_TEST_PROFILE: "fast", CI: "" }, ["2", "2"]],
    [{ HAPTIC_TEST_PROFILE: "fast", CI: "true" }, ["2", "2"]],
    [
      { HAPTIC_TEST_PROFILE: "fast", CI: "true", HAPTIC_LOCAL_RESOURCE_CONFIG: low },
      ["1", "1"],
    ],
    [
      {
        HAPTIC_EXECUTION_POLICY: "hosted-ci",
        GITHUB_ACTIONS: "true",
        RUNNER_ENVIRONMENT: "github-hosted",
        GITHUB_RUN_ID: "123",
        GITHUB_REPOSITORY: "fixture/repo",
        RUNNER_OS: "Linux",
      },
      ["4", "1"],
    ],
  ]) {
    const result = await runStage(
      "unit",
      process.execPath,
      [
        "-e",
        "console.log(JSON.stringify([process.env.VITEST_MAX_WORKERS,process.env.HAPTIC_TEST_BROWSER_WORKERS]))",
      ],
      {
        env: {
          HAPTIC_EXECUTION_POLICY: "local",
          LOCALAPPDATA: directory,
          HAPTIC_LOCAL_RESOURCE_CONFIG: config,
          ...env,
          HAPTIC_TEST_LEASE: JSON.stringify({
            ticket: lease.ticket,
            token: lease.token,
          }),
        },
        capture: true,
      },
    );
    assert.deepEqual(JSON.parse(result.output), expected);
  }
});

test("two builds or two browser runs of one checkout never overlap, however many jobs the host admits", async (t) => {
  // Builds write the checkout's `dist` and typecheck cache; Playwright empties its `test-results`.
  const scenario = async (profile) => {
    const directory = await mkdtemp(join(tmpdir(), `checkout outputs ${profile} `));
    const config = join(directory, "resources.json");
    const finish = join(directory, "finish");
    const runs = [];
    t.after(async () => {
      // Lets every process end, so a failed assertion leaves none behind.
      writeFileSync(finish, "");
      await Promise.all(runs.map((run) => run.exited));
      await rm(directory, { recursive: true, force: true });
    });
    const memory = join(directory, "memory.mjs");
    const owner = join(directory, "owner.mjs");
    await writeFile(
      config,
      JSON.stringify({ version: 1, profile: "standard", maxJobs: 6, maxBrowsers: 2, reserveGiB: 2 }),
    );
    // Admission depends on the limits alone, not on this machine's memory.
    await writeFile(memory, "process.availableMemory = () => 16 * 1024 ** 3;\n");
    await writeFile(
      owner,
      `import { runStage } from ${JSON.stringify(new URL("./test-runner.mjs", import.meta.url).href)};
await runStage(${JSON.stringify(profile)}, process.execPath, ["-e", ${JSON.stringify(
        `console.log("running"); const wait = () => require("node:fs").existsSync(${JSON.stringify(finish)}) || setTimeout(wait, 10); wait();`,
      )}]);
`,
    );
    const start = () => {
      const child = spawn(process.execPath, [`--import=${pathToFileURL(memory).href}`, owner], {
        env: {
          ...process.env,
          HAPTIC_EXECUTION_POLICY: "local",
          HAPTIC_TEST_PROFILE: "shared",
          HAPTIC_TEST_LEASE: "",
          HAPTIC_LOCAL_RESOURCE_CONFIG: config,
          // The per-user queue directory follows these, so the fixture has its own.
          LOCALAPPDATA: directory,
          TMPDIR: directory,
        },
        stdio: ["ignore", "pipe", "inherit"],
      });
      const run = { output: "" };
      run.exited = new Promise((resolve) => child.once("exit", resolve));
      run.first = new Promise((resolve) => {
        child.stdout.on("data", (chunk) => {
          run.output += chunk;
          if (run.output.includes('"event":"queued"')) resolve("queued");
          if (run.output.includes("running")) resolve("running");
        });
        child.once("exit", () => resolve("exited"));
      });
      runs.push(run);
      return run;
    };
    const first = start();
    const outcomes = [await first.first];
    const second = start();
    outcomes.push(await second.first);
    writeFileSync(finish, "");
    outcomes.push(await first.exited, await second.exited);
    assert.match(second.output, /running/);
    return outcomes;
  };
  const [build, browser, unit] = await Promise.all(
    ["build", "browser", "unit"].map(scenario),
  );
  assert.deepEqual(build, ["running", "queued", 0, 0]);
  assert.deepEqual(browser, ["running", "queued", 0, 0]);
  assert.deepEqual(unit, ["running", "running", 0, 0]);
});
