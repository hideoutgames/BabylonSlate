import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  acquireResources,
  workloadFor,
  workloads,
} from "./resource-admission.mjs";
import { runStage } from "./test-runner.mjs";
import { readLocalResourceConfig } from "./local-resource-config.mjs";
const hosted = {
  HAPTIC_EXECUTION_POLICY: "hosted-ci",
  GITHUB_ACTIONS: "true",
  RUNNER_ENVIRONMENT: "github-hosted",
  GITHUB_RUN_ID: "123",
  GITHUB_REPOSITORY: "fixture/repo",
  RUNNER_OS: "Linux",
};

async function fixture(t, config) {
  const directory = await mkdtemp(join(tmpdir(), "local resource config "));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, "local-resources.json");
  if (config !== undefined) await writeFile(path, JSON.stringify(config));
  return {
    path,
    options: {
      directory: join(directory, "admission"),
      env: { LOCALAPPDATA: directory, HAPTIC_LOCAL_RESOURCE_CONFIG: path },
      freeMemory: () => 5 * 1024 ** 3,
      pollMs: 5,
      timeoutMs: 500,
    },
  };
}

test("one user configuration lets separate callers build with four GiB free", async (t) => {
  const { path, options } = await fixture(t, {
    version: 1,
    profile: "low-memory",
  });
  for (const directory of ["first-worktree", "second-worktree"]) {
    const lease = await acquireResources(workloadFor("build", {}), {
      ...options,
      freeMemory: () => 4 * 1024 ** 3,
      directory: join(options.directory, directory),
    });
    await lease.release();
  }
  assert.deepEqual(JSON.parse(await readFile(path, "utf8")), {
    version: 1,
    profile: "low-memory",
  });
});

test("user config can tune headroom without weakening an explicit reservation", async (t) => {
  const { options } = await fixture(t, {
    version: 1,
    profile: "low-memory",
    reserveGiB: 3.5,
  });
  await assert.rejects(
    acquireResources(workloadFor("build", {}), options),
    /deadline/i,
  );
  const lease = await acquireResources(workloadFor("build", {}), {
    ...options,
    freeMemory: () => 5.5 * 1024 ** 3,
  });
  await lease.release();
});

test("invalid machine settings fail before queueing work", async (t) => {
  for (const config of [
    { version: 2, profile: "low-memory" },
    { version: 1, profile: "unbounded" },
    { version: 1, profile: "low-memory", reserveGiB: -1 },
    { version: 1, profile: "low-memory", maxHeavy: 0 },
    { version: 1, profile: "low-memory", maxBypasses: 1.5 },
    { version: 1, profile: "low-memory", reserveGiB: null },
    { version: 1, profile: "low-memory", maxHeavy: null },
    { version: 1, profile: "low-memory", maxBypasses: null },
    { version: 1, profile: "low-memory", cacheDirectory: "relative/cache" },
    { version: 1, profile: "low-memory", reserveGib: 3 },
  ]) {
    const { path, options } = await fixture(t, config);
    await assert.rejects(
      acquireResources(workloadFor("tooling", {}), options),
      (error) =>
        error.message.includes(path) && /configuration/i.test(error.message),
    );
    await assert.rejects(readdir(options.directory), { code: "ENOENT" });
  }
});

const limits = ({ maxRoots, maxHeavy, capacity }) => ({
  maxRoots,
  maxHeavy,
  ...capacity,
});

test("maxJobs and maxBrowsers set the standard limits and leave every other policy alone", async (t) => {
  const standard = { version: 1, profile: "standard" };
  for (const [config, maxRoots, maxHeavy, workers, browsers, memoryGiB, reserveGiB] of [
    [standard, 3, 3, 3, 1, 6, 4],
    [{ version: 1, profile: "low-memory" }, 1, 1, 3, 1, 6, 2],
    [undefined, 1, 1, 3, 1, 6, 2],
    [{ ...standard, maxJobs: 1 }, 1, 1, 3, 1, 6, 4],
    [{ ...standard, maxJobs: 2, maxBrowsers: 2 }, 2, 2, 3, 2, 6, 4],
    [{ ...standard, maxBrowsers: 3 }, 3, 3, 3, 3, 6, 4],
    [{ ...standard, maxJobs: 6 }, 6, 6, 6, 1, 12, 4],
    [
      { ...standard, maxJobs: 12, maxBrowsers: 4, maxHeavy: 5, reserveGiB: 12 },
      12, 5, 12, 4, 24, 12,
    ],
  ]) {
    const { options } = await fixture(t, config);
    assert.deepEqual(
      limits(await readLocalResourceConfig(options.env)),
      { maxRoots, maxHeavy, workers, browsers, memoryGiB, reserveGiB },
      JSON.stringify(config),
    );
  }
  const { options } = await fixture(t, {
    ...standard,
    maxJobs: 12,
    maxBrowsers: 4,
  });
  assert.deepEqual(
    limits(await readLocalResourceConfig({ ...options.env, ...hosted })),
    {
      maxRoots: 3,
      maxHeavy: 3,
      workers: 3,
      browsers: 1,
      memoryGiB: 6,
      reserveGiB: 4,
    },
  );
});

test("the fewest jobs still admit every workload, fast runs included", async (t) => {
  for (const maxJobs of [1, 2]) {
    const { options } = await fixture(t, {
      version: 1,
      profile: "standard",
      maxJobs,
    });
    for (const HAPTIC_TEST_PROFILE of ["shared", "fast"])
      for (const name of Object.keys(workloads)) {
        const lease = await acquireResources(
          workloadFor(name, { HAPTIC_TEST_PROFILE }),
          { ...options, freeMemory: () => 16 * 1024 ** 3 },
        );
        await lease.release();
      }
  }
});

test("an invalid job or browser limit names its setting before queueing work", async (t) => {
  for (const [settings, reason] of [
    [{ maxJobs: 0 }, /maxJobs must be/],
    [{ maxJobs: 13 }, /maxJobs must be/],
    [{ maxJobs: 2.5 }, /maxJobs must be/],
    [{ maxJobs: "6" }, /maxJobs must be/],
    [{ maxJobs: null }, /maxJobs must be/],
    [{ maxBrowsers: 0 }, /maxBrowsers must be/],
    [{ maxJobs: 12, maxBrowsers: 5 }, /maxBrowsers must be/],
    [{ maxBrowsers: 1.5 }, /maxBrowsers must be/],
    [{ maxBrowsers: null }, /maxBrowsers must be/],
    // Never above maxJobs, set or default.
    [{ maxJobs: 2, maxBrowsers: 3 }, /maxBrowsers must be .*maxJobs/],
    [{ maxBrowsers: 4 }, /maxBrowsers must be .*maxJobs/],
    [{ maxHeavy: 4 }, /maxHeavy must be an integer from 1 to 3/],
    [{ maxJobs: 6, maxHeavy: 7 }, /maxHeavy must be an integer from 1 to 6/],
    [{ maxJobs: 2, maxHeavy: 3 }, /maxHeavy must be an integer from 1 to 2/],
    [{ profile: "low-memory", maxJobs: 1 }, /maxJobs needs the standard profile/],
    [
      { profile: "low-memory", maxBrowsers: 1 },
      /maxBrowsers needs the standard profile/,
    ],
  ]) {
    const { path, options } = await fixture(t, {
      version: 1,
      profile: "standard",
      ...settings,
    });
    await assert.rejects(
      acquireResources(workloadFor("tooling", {}), options),
      (error) => error.message.includes(path) && reason.test(error.message),
      JSON.stringify(settings),
    );
    await assert.rejects(readdir(options.directory), { code: "ENOENT" });
  }
});

test("missing settings serialize locally and CI=true cannot ignore machine settings", async (t) => {
  const { options } = await fixture(t);
  const defaults = await readLocalResourceConfig(options.env);
  assert.equal(defaults.maxRoots, 1);
  assert.equal(defaults.capacity.reserveGiB, 2);
  // An explicit standard profile still keeps the 2 GiB headroom floor.
  const standard = await fixture(t, {
    version: 1,
    profile: "standard",
    reserveGiB: 1,
  });
  assert.equal(
    (await readLocalResourceConfig(standard.options.env)).capacity.reserveGiB,
    2,
  );
  await (await acquireResources(workloadFor("build", {}), options)).release();
  const { path } = await fixture(t, { version: 999 });
  await assert.rejects(
    acquireResources(workloadFor("build", {}), {
      ...options,
      env: { CI: "true", HAPTIC_LOCAL_RESOURCE_CONFIG: path },
    }),
    /configuration/i,
  );
  const lease = await acquireResources(workloadFor("build", {}), {
    ...options,
    env: { ...hosted, CI: "true", HAPTIC_LOCAL_RESOURCE_CONFIG: path },
    freeMemory: () => 6 * 1024 ** 3,
  });
  await lease.release();
});

test("all worktrees discover the same per-user config independent of their directory", async (t) => {
  const { path, options } = await fixture(t, {
    version: 1,
    profile: "low-memory",
  });
  const userDirectory = join(options.directory, "user-data");
  await mkdir(join(userDirectory, "Haptic"), { recursive: true });
  await writeFile(
    join(userDirectory, "Haptic", "local-resources.json"),
    await readFile(path),
  );
  const lease = await acquireResources(workloadFor("build", {}), {
    ...options,
    env: { LOCALAPPDATA: userDirectory },
  });
  await lease.release();
});

test("stage-specific config is validated before launching a child; CI remains independent", async (t) => {
  const { path } = await fixture(t, { version: 999 });
  const options = {
    capture: true,
    signal: AbortSignal.timeout(5000),
    env: {
      CI: "",
      HAPTIC_EXECUTION_POLICY: "local",
      HAPTIC_TEST_LEASE: "",
      HAPTIC_TEST_PROFILE: "shared",
      HAPTIC_LOCAL_RESOURCE_CONFIG: path,
    },
  };
  await assert.rejects(
    runStage(
      "tooling",
      process.execPath,
      ["-e", "console.log('ran')"],
      options,
    ),
    (error) =>
      error.message.includes(path) && /configuration/i.test(error.message),
  );
  const result = await runStage(
    "tooling",
    process.execPath,
    ["-e", "console.log('ci')"],
    {
      ...options,
      env: { ...options.env, ...hosted, CI: "true" },
    },
  );
  assert.equal(result.output.trim(), "ci");
});
