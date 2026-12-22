import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { observeHostMemory } from "./host-memory.mjs";
import { acquireResources } from "./resource-admission.mjs";
import { resourceReport } from "./test-resources.mjs";

test("unknown constraints and failed Windows probes remain explicit", async () => {
  const observation = await observeHostMemory({
    platform: "win32",
    totalmem: () => 16,
    availableMemory: () => 5,
    constrainedMemory: () => 0,
    windowsProbe: () => {
      throw new Error("denied");
    },
  });
  assert.equal(observation.effectiveLimitBytes, 16);
  assert.equal(observation.constrainedBytes, null);
  assert.equal(observation.systemCommitAvailableBytes, null);
  assert.match(observation.errors.join(), /unavailable/);
  const constrained = await observeHostMemory({
    platform: "linux",
    totalmem: () => 16,
    availableMemory: () => 5,
    constrainedMemory: () => 8,
  });
  assert.equal(constrained.effectiveLimitBytes, 8);
});

test("diagnostics expose owned reservations without secrets or unrelated environment", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "resource-report-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await mkdir(join(directory, "queue"));
  await writeFile(
    join(directory, "queue", "owned.json"),
    JSON.stringify({
      pid: 123,
      active: true,
      token: "private-ticket-token",
      command: "private-command",
      exclusive: "browser:private-checkout",
      request: { workers: 1, memoryGiB: 2, browsers: 0 },
      policy: {
        command: "private-policy-command",
        capacity: { secret: "private-capacity-value" },
      },
    }),
  );
  const report = await resourceReport({
    directory,
    env: {
      LOCALAPPDATA: directory,
      HAPTIC_LOCAL_RESOURCE_CONFIG: join(directory, "missing.json"),
      API_TOKEN: "private-api-token",
    },
    observeMemory: () => ({ availableBytes: null, errors: ["unavailable"] }),
  });
  assert.equal(report.tickets[0].reservation.memoryGiB, 2);
  assert.deepEqual(report.errors, ["unavailable"]);
  assert.doesNotMatch(JSON.stringify(report), /private-/);
});

test("diagnostics show the raised limits in effect and why a run of the same checkout waits", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "resource-limits-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const config = join(directory, "resources.json");
  await writeFile(
    config,
    JSON.stringify({
      version: 1,
      profile: "standard",
      maxJobs: 6,
      maxBrowsers: 2,
    }),
  );
  const options = {
    directory,
    env: { LOCALAPPDATA: directory, HAPTIC_LOCAL_RESOURCE_CONFIG: config },
    freeMemory: () => 16 * 1024 ** 3,
    memoryLimit: () => 16 * 1024 ** 3,
    exclusive: "browser:/one",
    pollMs: 5,
  };
  const browser = { workers: 1, browsers: 1, memoryGiB: 2 };
  const active = await acquireResources(browser, options);
  const abort = new AbortController();
  let waiting;
  const reason = await new Promise((resolve, reject) => {
    waiting = acquireResources(browser, {
      ...options,
      signal: abort.signal,
      onQueued: (queued) => resolve(queued.reason),
    });
    waiting.then(() => reject(new Error("the run must wait")), reject);
  });
  const report = await resourceReport({
    ...options,
    observeMemory: () => ({ availableBytes: 1, errors: [] }),
  });
  abort.abort();
  await assert.rejects(waiting, /cancelled/);
  await active.release();
  assert.deepEqual(report.config.capacity, {
    workers: 6,
    browsers: 2,
    memoryGiB: 12,
    reserveGiB: 4,
  });
  assert.equal(report.workers.rootWorkloads, 6);
  assert.equal(report.workers.browserWorkloads, 2);
  assert.match(reason, /same checkout/);
  assert.deepEqual(
    report.tickets.map((ticket) => ticket.waitingReason).sort(),
    [null, reason].sort(),
  );
});
