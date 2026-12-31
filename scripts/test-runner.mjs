import {
  acquireResources,
  claimInheritedLease,
} from "./resource-admission.mjs";
import { resolveExecutionPlan, workerArguments } from "./execution-plan.mjs";
import { hostedExecution } from "./execution-location.mjs";
import { existsSync } from "node:fs";
import { join } from "node:path";
import {
  pnpmCommand,
  repoRoot,
  runCommand,
  toolCli,
} from "./process-runner.mjs";
import { cachedVerificationPhase } from "./verification-cache.mjs";
import { verificationPolicy } from "./verification-policy.mjs";

let reporting = false;
/** A reader that closes early (`| head`) must not kill this owner before it releases. */
function report(value) {
  if (!reporting) {
    reporting = true;
    process.stdout.on("error", (error) => {
      if (error.code !== "EPIPE") throw error;
    });
  }
  process.stdout.write(
    (typeof value === "string" ? value : JSON.stringify(value)) + "\n",
  );
}

/**
 * Stages that write fixed paths in their checkout: a build its `dist` and typecheck cache, a browser run its
 * `test-results`, which Playwright empties first. Two of a kind never overlap in one checkout; separate worktrees may.
 */
const CHECKOUT_OUTPUT_PROFILES = ["build", "browser"];

export async function runStage(profile, command, args, options = {}) {
  const signal = options.signal;
  const environment = { ...process.env, ...options.env };
  const plan = await resolveExecutionPlan(profile, environment);
  const request = plan.request;
  const commandArgs = typeof args === "function" ? args(plan) : args;
  const inherited = plan.hosted
    ? null
    : await claimInheritedLease(environment.HAPTIC_TEST_LEASE, request);
  const lease =
    plan.hosted || inherited
      ? inherited
      : await acquireResources(request, {
          signal,
          env: environment,
          config: plan.config,
          owned: true,
          exclusive: CHECKOUT_OUTPUT_PROFILES.includes(profile)
            ? `${profile}:${repoRoot}`
            : undefined,
          onQueued: (waiting) => report({ event: "queued", profile, ...waiting }),
        });
  const env = {
    ...environment,
    VITEST_MAX_WORKERS: String(plan.workers),
    HAPTIC_TEST_BROWSER_WORKERS: String(plan.browserWorkers),
    HAPTIC_TEST_RETRIES: String(plan.retries),
    ...(lease
      ? {
          HAPTIC_TEST_LEASE: JSON.stringify({
            ticket: lease.ticket,
            token: lease.token,
            scope: lease.scope ?? lease.token,
          }),
        }
      : {}),
  };
  for (const message of plan.messages) report(message);
  report({ event: "stage", profile, queueMs: lease?.queueMs ?? 0 });
  try {
    // A host owner may tighten policy while this immutable plan is queued.
    // Admission already combines current reservations, but must not launch the
    // old CLI worker settings under a newly stricter host policy.
    const current = await resolveExecutionPlan(profile, environment);
    if (
      current.workers < plan.workers ||
      current.browserWorkers < plan.browserWorkers ||
      current.workspaceConcurrency < plan.workspaceConcurrency ||
      current.config.maxRoots < plan.config.maxRoots ||
      current.config.capacity.browsers < plan.config.capacity.browsers ||
      current.config.capacity.reserveGiB > plan.config.capacity.reserveGiB
    )
      throw new Error(
        "Host resource policy became more restrictive while waiting; no command started. Start a new invocation to resolve the updated policy.",
      );
    const result = await runCommand(command, commandArgs, {
      ...options,
      env,
      onSpawn: (pid) => lease?.child(pid),
    });
    report({
      event: "stage-result",
      profile,
      exitCode: result.code,
      nativeExitCode: result.nativeExitCode,
      signal: result.signal,
      executionMs: result.elapsedMs,
      queueMs: lease?.queueMs ?? 0,
    });
    if (result.code !== 0)
      throw Object.assign(
        new Error(`${profile} command failed (${result.code})`),
        { exitCode: result.code },
      );
    return result;
  } finally {
    await lease?.release();
  }
}

/** `args` may be a function of the resolved plan, like runStage's. */
export async function runPnpm(profile, args, options) {
  const [command] = pnpmCommand([]);
  return runStage(
    profile,
    command,
    (plan) => pnpmCommand(typeof args === "function" ? args(plan) : args)[1],
    options,
  );
}

/**
 * ESLint's own per-file result cache. An entry is reused only for the same file content (not modification time,
 * which a checkout resets), ESLint and Node versions and computed config; plugin code is not part of it, so CI keys
 * the restored cache on the lockfile as well.
 */
const ESLINT_CACHE_LOCATION = ".cache/eslint/";
const ESLINT_CACHE = [
  "--cache",
  "--cache-strategy",
  "content",
  "--cache-location",
  ESLINT_CACHE_LOCATION,
];

/**
 * Workspace typechecks run `tsc --noEmit`, which reads sibling workspaces' sources (every export points at `src`),
 * never their build outputs, so they need no dependency order and run as many at once as the plan allows.
 */
function typecheckConcurrency(plan) {
  return [`--workspace-concurrency=${plan.workspaceConcurrency}`, "--no-sort"];
}

async function vitest(args, options = {}) {
  return runStage(
    options.profile ?? "dom",
    process.execPath,
    (plan) => [
      toolCli("vitest"),
      "run",
      "--config",
      "vitest.workspace.ts",
      ...workerArguments(args, plan, "vitest"),
    ],
    options,
  );
}

export function unitProfile(args) {
  const projectIndex = args.indexOf("--project");
  const project =
    projectIndex >= 0
      ? args[projectIndex + 1]
      : args
          .find((arg) => arg.startsWith("--project="))
          ?.slice("--project=".length);
  if (project === "node") return "unit";
  if (
    args.length &&
    args.every(
      (arg) =>
        arg === "playwright.config.test.ts" ||
        /^(?:apps\/docs|apps\/player|apps\/desktop)\//.test(arg),
    )
  )
    return "unit";
  return args.length ? "focused" : "dom";
}

/**
 * Editor DOM test files per Vitest run. Locally each batch of 50 restarts Vitest, so a low-memory host never holds
 * the whole suite's module graph in one main process. The hosted runner has the memory for one run, which transforms
 * the shared editor modules once and keeps its workers busy across every file.
 */
function editorDomBatches(files, hosted) {
  if (hosted) return [files];
  const batches = [];
  for (let index = 0; index < files.length; index += 50)
    batches.push(files.slice(index, index + 50));
  return batches;
}

/** Each contract file runs in its own process; hosted CI runs as many at once as it has workers, locally one. */
export function toolingArguments(args, plan) {
  return [
    "--test",
    `--test-concurrency=${plan.hosted ? plan.workers : 1}`,
    ...(args.length ? args : ["scripts/*.test.mjs"]),
  ];
}

/**
 * Hosted CI lints a checkout without a restored cache on as many threads as it has workers. Each file lints
 * independently (the config is not type-aware), and worker threads only read the cache, which the main thread writes.
 * A restored cache leaves only changed files to lint, which one thread finishes sooner than workers start; locally
 * ESLint keeps its single thread.
 */
function lintArguments(args, plan, cwd) {
  const threads =
    plan.hosted && !existsSync(join(cwd, ESLINT_CACHE_LOCATION))
      ? [`--concurrency=${plan.workers}`]
      : [];
  return [
    "exec",
    "eslint",
    ...ESLINT_CACHE,
    ...threads,
    ...(args.length ? args : ["."]),
  ];
}

/**
 * Every package's tests in one instrumented Vitest run, with no editor tests: a package's coverage gate counts what the
 * other packages' tests reach in it too, so the run is never split without merging its parts' coverage.
 */
async function packageCoverage(options = {}) {
  await vitest(["--coverage"], {
    ...options,
    profile: "coverage",
    env: { VITEST_COVERAGE: "1", NODE_DISABLE_COMPILE_CACHE: "1" },
  });
}

async function editorLogicTests(options = {}) {
  await vitest(["--project", "node", "apps/editor"], {
    ...options,
    profile: "unit",
    env: { VITEST_COVERAGE: "0" },
  });
}

async function editorDomTests(options = {}) {
  const listed = await runStage(
    "dom",
    process.execPath,
    [
      toolCli("vitest"),
      "list",
      "--config",
      "vitest.workspace.ts",
      "--project",
      "jsdom",
      "apps/editor",
      "--filesOnly",
      "--json",
    ],
    {
      signal: options.signal,
      capture: true,
      env: { ...options.env, VITEST_COVERAGE: "0" },
    },
  );
  if (listed.code) throw new Error(listed.output);
  const files = JSON.parse(listed.output)
    .map((entry) => entry.file)
    .sort();
  if (!files.length)
    throw new Error("Editor DOM discovery unexpectedly selected no tests");
  const hosted = hostedExecution({ ...process.env, ...options.env });
  for (const batch of editorDomBatches(files, hosted)) {
    await vitest(["--project", "jsdom", ...batch], {
      ...options,
      env: { VITEST_COVERAGE: "0" },
    });
  }
}

async function editorTests(options = {}) {
  await editorLogicTests(options);
  await editorDomTests(options);
}

/** What each part of the unit work runs (`unitParts` in verification-policy.mjs names and orders them). */
const UNIT_PART_STAGES = {
  packages: packageCoverage,
  "editor-logic": editorLogicTests,
  "editor-dom": editorDomTests,
};

/**
 * `pnpm test:coverage` is the whole unit work, one part after the other. `--part=<name>` runs that part alone, as each
 * of Verify's unit jobs does, so the parts together are the whole and no other argument can leave tests out.
 */
export function selectedUnitParts(args) {
  const { unitParts } = verificationPolicy;
  if (!args.length) return unitParts;
  const part = args.length === 1 ? /^--part=(.*)$/.exec(args[0])?.[1] : undefined;
  if (!unitParts.includes(part))
    throw new Error(
      `coverage accepts only --part=<${unitParts.join("|")}> and no filters; use pnpm test for focused checks`,
    );
  return [part];
}

async function fullVerification(options = {}) {
  const phase = (id, command, execute, scope) =>
    cachedVerificationPhase({ id, command, scope }, execute, {
      env: { ...process.env, ...options.env },
    });
  await phase("full-tooling", ["test:tooling"], () =>
    runPnpm("unit", ["run", "test:tooling"], options),
  );
  await phase("full-distribution", ["test:distribution"], () =>
    runPnpm("unit", ["run", "test:distribution"], options),
  );
  await phase(
    "full-typecheck",
    ["typecheck"],
    () =>
      runPnpm(
        "build",
        (plan) => [...typecheckConcurrency(plan), "-r", "typecheck"],
        options,
      ),
    "typecheck",
  );
  await phase("full-lint", ["lint"], () =>
    runPnpm("unit", ["run", "lint"], options),
  );
  await phase("full-unit", ["test:coverage"], () =>
    runTests("coverage", [], options),
  );
  // Browser outcomes are always exercised when full verification is explicitly requested.
  await runTests("e2e", [], options);
  await phase("full-docs", ["docs-site", "build"], () =>
    runPnpm("build", ["--filter", "docs-site", "build"], options),
  );
}

export async function runTests(mode, args, options = {}) {
  if (mode === "unit")
    return vitest(args, { ...options, profile: unitProfile(args) });
  if (mode === "tooling")
    return runStage(
      "tooling",
      process.execPath,
      (plan) => toolingArguments(args, plan),
      options,
    );
  if (mode === "watch")
    return runStage(
      "dom",
      process.execPath,
      (plan) => [
        toolCli("vitest"),
        "--config",
        "vitest.workspace.ts",
        ...workerArguments(args, plan, "vitest"),
      ],
      options,
    );
  if (["typecheck", "build-all", "lint"].includes(mode)) {
    const selectors = [];
    const forwarded = [];
    for (let index = 0; index < args.length; index++) {
      const arg = args[index];
      if (mode !== "lint" && ["--filter", "-F"].includes(arg)) {
        const selector = args[++index];
        if (!selector || selector.startsWith("-"))
          throw new Error(`${arg} requires a workspace selector`);
        selectors.push(arg, selector);
      } else if (mode !== "lint" && /^--filter=/.test(arg)) {
        if (arg === "--filter=") throw new Error("--filter requires a workspace selector");
        selectors.push(arg);
      } else forwarded.push(arg);
    }
    const command =
      mode === "lint"
        ? (plan) => lintArguments(args, plan, options.cwd ?? repoRoot)
        : (plan) => [
            // Builds consume their dependencies' outputs, so they keep pnpm's dependency order, one at a time.
            ...(mode === "build-all"
              ? ["--workspace-concurrency=1"]
              : typecheckConcurrency(plan)),
            ...selectors,
            // A selector that names no workspace (`@haptic/editor` for `editor`) would otherwise check nothing and pass.
            ...(selectors.length ? ["--fail-if-no-match"] : []),
            "-r",
            mode === "build-all" ? "build" : "typecheck",
            ...forwarded,
          ];
    return runPnpm(mode === "lint" ? "unit" : "build", command, options);
  }
  if (mode === "coverage") {
    // Resolved before any stage starts, so a wrong argument runs nothing.
    for (const part of selectedUnitParts(args))
      await UNIT_PART_STAGES[part](options);
    return;
  }
  if (args.length && ["editor", "verify"].includes(mode))
    throw new Error(
      `${mode} does not accept filters; use pnpm test for focused checks`,
    );
  if (mode === "editor") return editorTests(options);
  if (mode === "verify") return fullVerification(options);
  if (mode === "e2e" || mode === "build") {
    const { runBrowserTests, buildTestArtifact } =
      await import("./test-build.mjs");
    return mode === "build"
      ? buildTestArtifact(options)
      : runBrowserTests(args, options);
  }
  throw new Error(`Unknown test mode: ${mode}`);
}
