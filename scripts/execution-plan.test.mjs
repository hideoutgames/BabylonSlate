import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveExecutionPlan, workerArguments } from "./execution-plan.mjs";

test("low-memory policy clamps fast/CI requests without making builds impossible", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "execution-policy-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, "machine.json");
  for (const reserve of [1, 4.5]) {
    await writeFile(
      path,
      JSON.stringify({
        version: 1,
        profile: "low-memory",
        reserveGiB: reserve,
        maxHeavy: 3,
        maxBypasses: 10,
      }),
    );
    for (const profile of ["build", "unit", "browser", "coverage", "tooling"]) {
      const plan = await resolveExecutionPlan(profile, {
        CI: "true",
        HAPTIC_TEST_PROFILE: "fast",
        LOCALAPPDATA: directory,
        HAPTIC_LOCAL_RESOURCE_CONFIG: path,
      });
      assert.equal(plan.hosted, false);
      assert.equal(plan.workers, 1);
      assert.equal(plan.browserWorkers, 1);
      assert.equal(plan.workspaceConcurrency, 1);
      assert.equal(plan.retries, 0);
      assert.equal(plan.config.capacity.reserveGiB, Math.max(2, reserve));
      assert.equal(plan.config.maxRoots, 1);
      assert.equal(plan.config.maxBypasses, 0);
      assert.ok(plan.request.workers <= plan.config.capacity.workers);
      assert.ok(Object.isFrozen(plan.request));
      assert.ok(
        workerArguments(["selected.test.ts"], plan, "vitest").includes(
          "--maxWorkers=1",
        ),
      );
      assert.ok(
        workerArguments(["selected.spec.ts"], plan, "browser").includes(
          "--workers=1",
        ),
      );
      for (const flag of [
        "--maxWorkers=8",
        "--max-workers=8",
        "--minWorkers",
        "--fileParallelism=true",
        "--retry=4",
      ])
        assert.throws(
          () => workerArguments([flag], plan, "vitest"),
          /overrides/,
        );
      for (const flag of ["--workers=7", "-j4", "--retries=2"])
        assert.throws(
          () => workerArguments([flag], plan, "browser"),
          /overrides/,
        );
    }
  }
  await assert.rejects(
    resolveExecutionPlan("unit", { HAPTIC_LOCAL_RESOURCE_CONFIG: "" }),
    /empty override/,
  );
});

test("partial/spurious CI context cannot select hosted execution", async () => {
  const hosted = {
    HAPTIC_EXECUTION_POLICY: "hosted-ci",
    GITHUB_ACTIONS: "true",
    RUNNER_ENVIRONMENT: "github-hosted",
    GITHUB_RUN_ID: "123",
    GITHUB_REPOSITORY: "fixture/repo",
    RUNNER_OS: "Linux",
  };
  for (const key of [
    "GITHUB_ACTIONS",
    "RUNNER_ENVIRONMENT",
    "GITHUB_RUN_ID",
    "GITHUB_REPOSITORY",
    "RUNNER_OS",
  ]) {
    await assert.rejects(
      resolveExecutionPlan("unit", { ...hosted, [key]: "", CI: "true" }),
      /runner context/,
    );
  }
  const plan = await resolveExecutionPlan("unit", hosted);
  assert.equal(plan.hosted, true);
  assert.equal(plan.workers, 4);
  assert.equal(plan.browserWorkers, 1);
  // One typecheck program per runner vCPU, for the build profile too.
  assert.equal((await resolveExecutionPlan("build", hosted)).workspaceConcurrency, 4);
});

test("an alternate or missing configuration cannot relax an existing host policy", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "host-policy-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await mkdir(join(directory, "Haptic"));
  await writeFile(
    join(directory, "Haptic/local-resources.json"),
    JSON.stringify({ version: 1, profile: "low-memory", reserveGiB: 4.5 }),
  );
  const alternative = join(directory, "worktree.json");
  await writeFile(
    alternative,
    JSON.stringify({ version: 1, profile: "standard", reserveGiB: 1 }),
  );
  for (const path of [alternative, join(directory, "absent.json")]) {
    const plan = await resolveExecutionPlan("unit", {
      LOCALAPPDATA: directory,
      HAPTIC_LOCAL_RESOURCE_CONFIG: path,
      HAPTIC_TEST_PROFILE: "fast",
    });
    assert.equal(plan.workers, 1);
    assert.equal(plan.config.maxRoots, 1);
    assert.equal(plan.config.capacity.reserveGiB, 4.5);
  }
});

test("an alternate configuration cannot raise the job, browser or memory limits of a standard host", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "host-limits-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await mkdir(join(directory, "Haptic"));
  const host = join(directory, "Haptic/local-resources.json");
  const alternative = join(directory, "worktree.json");
  const standard = { version: 1, profile: "standard" };
  const limits = async () => {
    const { config } = await resolveExecutionPlan("unit", {
      LOCALAPPDATA: directory,
      HAPTIC_LOCAL_RESOURCE_CONFIG: alternative,
    });
    const { maxRoots, maxHeavy, capacity } = config;
    return { maxRoots, maxHeavy, ...capacity };
  };
  await writeFile(
    alternative,
    JSON.stringify({ ...standard, maxJobs: 12, maxBrowsers: 4 }),
  );
  await writeFile(
    host,
    JSON.stringify({ ...standard, maxJobs: 5, maxBrowsers: 2 }),
  );
  const five = { maxRoots: 5, maxHeavy: 5, workers: 5, memoryGiB: 10 };
  assert.deepEqual(await limits(), { ...five, browsers: 2, reserveGiB: 4 });
  // A host file without the settings keeps its three jobs and one browser run.
  await writeFile(host, JSON.stringify(standard));
  const three = { maxRoots: 3, maxHeavy: 3, workers: 3, memoryGiB: 6 };
  assert.deepEqual(await limits(), { ...three, browsers: 1, reserveGiB: 4 });
  // The alternative may still ask for less than the host allows.
  await writeFile(
    host,
    JSON.stringify({ ...standard, maxJobs: 12, maxBrowsers: 4 }),
  );
  await writeFile(alternative, JSON.stringify({ ...standard, maxJobs: 5 }));
  assert.deepEqual(await limits(), { ...five, browsers: 1, reserveGiB: 4 });
});
