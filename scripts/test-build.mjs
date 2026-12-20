import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile, rm } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { repoRoot } from "./process-runner.mjs";
import { buildInputState } from "./source-state.mjs";
import { runPnpm, runStage } from "./test-runner.mjs";
import { readLocalResourceConfig } from "./local-resource-config.mjs";
import { hostedExecution } from "./execution-location.mjs";
import { workerArguments } from "./worker-arguments.mjs";
import {
  buildEnvironmentFingerprint,
  findLocalArtifact,
  findSharedArtifact,
  publishLocalArtifact,
  publishSharedArtifact,
  verifyArtifactFiles,
} from "./shared-test-artifacts.mjs";

export function artifactIdentity(source, configuration = {}) {
  const inputs = {
    version: 2,
    source: source.digest,
    node: process.version,
    platform: process.platform,
    arch: process.arch,
    base: "/",
    testMode: true,
    ...configuration,
  };
  return {
    ...inputs,
    commit: source.commit,
    key: createHash("sha256").update(JSON.stringify(inputs)).digest("hex"),
  };
}
export function verifyArtifactIdentity(actual, expected) {
  return Boolean(
    actual?.key &&
    actual.key === expected.key &&
    actual.source === expected.source &&
    actual.testMode === true &&
    actual.base === expected.base &&
    actual.node === expected.node &&
    actual.platform === expected.platform &&
    actual.arch === expected.arch &&
    actual.buildContract === expected.buildContract &&
    actual.environment === expected.environment,
  );
}

async function validArtifact(directory, expected) {
  try {
    const actual = JSON.parse(
      await readFile(join(directory, ".test-build.json"), "utf8"),
    );
    return (
      verifyArtifactIdentity(actual, expected) &&
      (await verifyArtifactFiles(directory, actual))
    );
  } catch {
    return false;
  }
}

async function currentIdentity(environment) {
  return artifactIdentity(await buildInputState(repoRoot), {
    environment: await buildEnvironmentFingerprint(repoRoot, environment),
    buildContract: buildContract(environment),
  });
}

function buildContract(environment) {
  const mode = environment.HAPTIC_TEST_BUILD_MODE ?? "standalone";
  if (mode === "standalone") return "standalone-typecheck";
  if (mode !== "ci-bundle" || !hostedExecution(environment))
    throw new Error(
      "ci-bundle builds require the explicit GitHub-hosted execution policy; local standalone builds retain typechecking",
    );
  return "independent-required-static";
}

async function assertUnchanged(expected, environment, message) {
  if (!verifyArtifactIdentity(await currentIdentity(environment), expected))
    throw new Error(message);
}

/** Recheck after browser admission: source can change while a built run queues. */
export async function verifyBrowserArtifact(
  directory,
  environment = process.env,
) {
  const identity = await currentIdentity(environment);
  if (!(await validArtifact(directory, identity)))
    throw new Error(
      "Browser artifact does not match current source, toolchain, build contract or file integrity",
    );
  await assertUnchanged(
    identity,
    environment,
    "Source changed while verifying the queued browser artifact",
  );
  return identity;
}

async function sharedCache(environment) {
  if (hostedExecution(environment)) return null;
  return (await readLocalResourceConfig(environment)).cacheDirectory;
}

export async function buildTestArtifact(options = {}) {
  const environment = { ...process.env, ...options.env };
  const identity = await currentIdentity(environment);
  const root = join(repoRoot, ".cache", "test-build");
  const cache = await sharedCache(environment);
  const local = await findLocalArtifact(root, identity, validArtifact);
  const cached =
    local ?? (await findSharedArtifact(cache, identity, validArtifact));
  if (cached) {
    await assertUnchanged(
      identity,
      environment,
      "Source changed during build cache lookup",
    );
    if (local)
      await publishSharedArtifact(cache, local, identity, validArtifact);
    await assertUnchanged(
      identity,
      environment,
      "Source changed during build cache lookup",
    );
    return { directory: cached, identity, cached: true };
  }
  // The build lease serializes writes to player/dist and editor/dist across local callers.
  const resultPath = join(root, `.request-${randomUUID()}.json`);
  const env = {
    ...options.env,
    VITE_TEST_MODE: "true",
    VITE_BASE_PATH: "/",
    // Git Bash must not rewrite the URL base to its Windows installation path.
    MSYS2_ENV_CONV_EXCL: [environment.MSYS2_ENV_CONV_EXCL, "VITE_BASE_PATH"]
      .filter(Boolean)
      .join(";"),
    HAPTIC_TEST_BUILD_DESTINATION: join(root, identity.key),
    HAPTIC_TEST_BUILD_IDENTITY: JSON.stringify(identity),
    HAPTIC_TEST_BUILD_RESULT: resultPath,
  };
  try {
    await runStage(
      "build",
      process.execPath,
      [join(repoRoot, "scripts", "build-test-artifact.mjs")],
      { ...options, env },
    );
    const result = JSON.parse(await readFile(resultPath, "utf8"));
    if (!(await validArtifact(result.directory, identity)))
      throw new Error(
        "Test artifact was not published with the requested identity",
      );
    await assertUnchanged(
      identity,
      environment,
      "Source changed during the build; artifact rejected",
    );
    return { directory: result.directory, identity, cached: result.cached };
  } finally {
    await rm(resultPath, { force: true });
  }
}

/**
 * The browser suite's bundles (the editor, and the player its build copies into `player/`) as `chunk-cycles.mjs`
 * checks the production build: a chunk that reads a binding across an import cycle while it evaluates stops the app
 * booting, and every browser test would wait out its timeout. Such a build fails here and is never published, so a
 * cached artifact has passed it.
 */
async function checkChunkGraph(directory) {
  const { chunkGraphFails, findChunkCycles, formatReport } = await import("./chunk-cycles.mjs");
  const report = findChunkCycles([directory]);
  if (chunkGraphFails(report))
    throw new Error(
      `The test build cannot boot: a chunk reads a binding across a chunk import cycle while it evaluates, or imports ` +
        `a worker's entry file (scripts/chunk-cycles.mjs).\n${formatReport(report)}`,
    );
  if (report.cycles.length > 0) process.stdout.write(`${formatReport(report)}\n`);
}

export async function buildOwnedArtifact(options = {}) {
  const directory = process.env.HAPTIC_TEST_BUILD_DESTINATION;
  const expected = JSON.parse(process.env.HAPTIC_TEST_BUILD_IDENTITY ?? "null");
  const resultPath = process.env.HAPTIC_TEST_BUILD_RESULT;
  const root = resolve(repoRoot, ".cache", "test-build");
  if (
    !directory ||
    !expected ||
    !/^[a-f0-9]{64}$/.test(expected.key) ||
    resolve(directory) !== join(root, expected.key) ||
    !resultPath ||
    dirname(resolve(resultPath)) !== root ||
    !/^\.request-[a-f0-9-]+\.json$/.test(basename(resultPath))
  )
    throw new Error("Invalid build destination");
  // This child starts only after admission. Check current inputs before any hit,
  // including output a different worktree published while this one was queued.
  await assertUnchanged(
    expected,
    process.env,
    "Source changed while the build was queued",
  );
  const cache = await sharedCache(process.env);
  const report = async (published, cached) => {
    await mkdir(root, { recursive: true });
    await writeFile(
      resultPath,
      JSON.stringify({ directory: published, cached }) + "\n",
    );
  };
  const cached =
    (await findLocalArtifact(root, expected, validArtifact)) ??
    (await findSharedArtifact(cache, expected, validArtifact));
  if (cached) {
    await assertUnchanged(
      expected,
      process.env,
      "Source changed while the build was queued",
    );
    await report(cached, true);
    return;
  }
  // Each hosted browser shard bundles independently. This is not a claim that
  // typechecking already passed: the separate required static check owns it.
  const stage = { signal: options.signal };
  if (buildContract(process.env) === "independent-required-static") {
    await runPnpm("build", ["--filter", "player", "exec", "vite", "build"], stage);
    await runPnpm("build", ["--filter", "editor", "exec", "vite", "build"], stage);
  } else await runPnpm("build", ["--filter", "editor", "build"], stage);
  // A build cancelled after its last stage publishes nothing.
  const unchanged = () => {
    options.signal?.throwIfAborted();
    return assertUnchanged(
      expected,
      process.env,
      "Source changed during the build; artifact rejected",
    );
  };
  await unchanged();
  const dist = join(repoRoot, "apps", "editor", "dist");
  await checkChunkGraph(dist);
  options.signal?.throwIfAborted();
  const published = await publishLocalArtifact(
    dist,
    root,
    expected,
    validArtifact,
    unchanged,
  );
  options.signal?.throwIfAborted();
  await publishSharedArtifact(cache, published, expected, validArtifact);
  await writeFile(
    join(root, "latest.json"),
    JSON.stringify({ directory: published, identity: expected }) + "\n",
  );
  await report(published, false);
}

export async function runBrowserTests(args, options = {}) {
  const environment = { ...process.env, ...options.env };
  let artifact;
  if (environment.HAPTIC_TEST_ARTIFACT) {
    const directory = resolve(repoRoot, environment.HAPTIC_TEST_ARTIFACT);
    const identity = await verifyBrowserArtifact(directory, environment);
    artifact = { directory, identity };
  } else artifact = await buildTestArtifact(options);
  return runStage(
    "browser",
    process.execPath,
    (plan) => [
      join(repoRoot, "scripts", "browser-session.mjs"),
      artifact.directory,
      ...workerArguments(args, plan, "browser"),
    ],
    options,
  );
}
