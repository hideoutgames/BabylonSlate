import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import {
  acquireResources,
  capacity,
  publish,
  workloadFor,
  claimInheritedLease,
  removeAbandoned,
  resourceStateDirectory,
  withAdmissionLock,
} from "./resource-admission.mjs";
import { runCommand } from "./process-runner.mjs";

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), "test admission "));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const configPath = join(directory, "machine-default.json");
  await writeFile(
    configPath,
    JSON.stringify({ version: 1, profile: "standard" }),
  );
  return {
    directory,
    env: { LOCALAPPDATA: directory, HAPTIC_LOCAL_RESOURCE_CONFIG: configPath },
    pollMs: 5,
    freeMemory: () => 16 * 1024 ** 3,
    memoryLimit: () => 16 * 1024 ** 3,
  };
}
const small = { workers: 1, memoryGiB: 1, browsers: 0 };

async function standardHost(options, settings) {
  await writeFile(
    options.env.HAPTIC_LOCAL_RESOURCE_CONFIG,
    JSON.stringify({ version: 1, profile: "standard", ...settings }),
  );
}

/** Requests a lease that must wait; `reason` is what the queue reports and `pending` its later lease. */
async function held(t, request, options) {
  const abort = new AbortController();
  let reportQueued;
  const queued = new Promise((resolve) => {
    reportQueued = resolve;
  });
  const pending = acquireResources(request, {
    ...options,
    signal: abort.signal,
    onQueued: reportQueued,
  });
  pending.catch(() => {});
  t.after(async () => {
    abort.abort();
    await pending.catch(() => {});
  });
  const outcome = await Promise.race([queued, pending]);
  assert.equal(outcome.ticket, undefined, "the request must wait");
  return { pending, reason: outcome.reason };
}

test("shared browser work fits a six-GiB host budget while retaining headroom", async (t) => {
  const options = await fixture(t);
  const lease = await acquireResources(workloadFor("browser", {}), {
    ...options,
    freeMemory: () => 6 * 1024 ** 3,
    timeoutMs: 1000,
  });
  await lease.release();
  assert.deepEqual(await readdir(join(options.directory, "queue")), []);
});

test("application builds fit a six-GiB host budget while retaining headroom", async (t) => {
  const options = await fixture(t);
  const lease = await acquireResources(workloadFor("build", {}), {
    ...options,
    freeMemory: () => 6 * 1024 ** 3,
    timeoutMs: 1000,
  });
  await lease.release();
  assert.deepEqual(await readdir(join(options.directory, "queue")), []);
});

test("fast browser runs queue when overlapping work would exceed the memory budget", async (t) => {
  const options = await fixture(t);
  const fast = workloadFor("browser", { HAPTIC_TEST_PROFILE: "fast" });
  assert.deepEqual(fast, { workers: 2, browsers: 1, memoryGiB: 4 });
  assert.equal(workloadFor("dom", {}).workers, 1);
  assert.throws(
    () => workloadFor("dom", { HAPTIC_TEST_PROFILE: "unbounded" }),
    /profile/i,
  );
  const first = await acquireResources({ ...small, memoryGiB: 3 }, options);
  let queued;
  const observed = new Promise((resolve) => {
    queued = resolve;
  });
  let admitted = false;
  const pending = acquireResources(fast, { ...options, onQueued: queued }).then(
    (lease) => {
      admitted = true;
      return lease;
    },
  );
  await observed;
  assert.equal(admitted, false);
  await first.release();
  await (await pending).release();
});

test("a transient Windows replacement lock retains the old reservation until atomic publication", async (t) => {
  const options = await fixture(t);
  const path = join(options.directory, "ticket.json");
  const previous = { active: true, childPid: null };
  const next = { active: true, childPid: 42 };
  await writeFile(path, JSON.stringify(previous));
  let attempts = 0;
  await publish(path, next, async (from, to) => {
    assert.deepEqual(JSON.parse(await readFile(to, "utf8")), previous);
    if (++attempts < 3)
      throw Object.assign(new Error("file is open"), { code: "EPERM" });
    await rename(from, to);
  });
  assert.equal(attempts, 3);
  assert.deepEqual(JSON.parse(await readFile(path, "utf8")), next);
  assert.deepEqual((await readdir(options.directory)).sort(), [
    "machine-default.json",
    "ticket.json",
  ]);
  let failures = 0;
  await assert.rejects(
    publish(path, previous, async () => {
      failures++;
      throw Object.assign(new Error("I/O failed"), { code: "EIO" });
    }),
    { code: "EIO" },
  );
  assert.equal(failures, 1);
  assert.deepEqual(JSON.parse(await readFile(path, "utf8")), next);
  assert.deepEqual((await readdir(options.directory)).sort(), [
    "machine-default.json",
    "ticket.json",
  ]);
});

test("four independent callers admit three shared workers and preserve FIFO progress", async (t) => {
  const options = await fixture(t);
  const events = [];
  let active = 0,
    peak = 0;
  let filled;
  const firstWave = new Promise((resolve) => {
    filled = resolve;
  });
  await Promise.all(
    [0, 1, 2, 3].map(async (id) => {
      const lease = await acquireResources(small, options);
      events.push(id);
      peak = Math.max(peak, ++active);
      if (active === 3) filled();
      await firstWave;
      active--;
      await lease.release();
    }),
  );
  assert.equal(peak, 3);
  assert.deepEqual([...events].sort(), [0, 1, 2, 3]);
  assert.deepEqual(await readdir(join(options.directory, "queue")), []);
});

test("maxJobs: 6 admits six light jobs and holds the seventh until one ends", async (t) => {
  const options = await fixture(t);
  await standardHost(options, { maxJobs: 6 });
  const tooling = workloadFor("tooling", {});
  const leases = [];
  for (let job = 0; job < 6; job++)
    leases.push(await acquireResources(tooling, { ...options, timeoutMs: 1000 }));
  const { pending } = await held(t, tooling, options);
  await leases.pop().release();
  leases.push(await pending);
  for (const lease of leases) await lease.release();
});

test("maxBrowsers: 2 admits two browser runs and holds the third until one ends", async (t) => {
  const options = await fixture(t);
  await standardHost(options, { maxBrowsers: 2 });
  const browser = workloadFor("browser", {});
  const first = await acquireResources(browser, options);
  const second = await acquireResources(browser, {
    ...options,
    timeoutMs: 1000,
  });
  const { pending } = await held(t, browser, options);
  await first.release();
  await (await pending).release();
  await second.release();
});

test("raised limits still hold a job that the available memory does not cover", async (t) => {
  const options = await fixture(t);
  await standardHost(options, { maxJobs: 6 });
  let freeGiB = 9;
  options.freeMemory = () => freeGiB * 1024 ** 3;
  const dom = workloadFor("dom", {});
  const first = await acquireResources(dom, options);
  const second = await acquireResources(dom, options);
  // 4 GiB reserve + 4 GiB promised + 2 GiB requested.
  const { pending } = await held(t, dom, options);
  freeGiB = 10;
  await (await pending).release();
  await first.release();
  await second.release();
});

test("jobs admitted under a lower limit hold later callers to it until they end", async (t) => {
  const options = await fixture(t);
  await standardHost(options, {});
  const strict = await acquireResources(small, options);
  await standardHost(options, { maxJobs: 6 });
  const second = await acquireResources(small, options);
  const third = await acquireResources(small, options);
  const { pending } = await held(t, small, options);
  for (const lease of [strict, second, third]) await lease.release();
  // The held caller is admitted as soon as one of them ends. If another of them still runs then, it is itself admitted
  // under the lower limit and holds later callers to it, so it ends too before the new limit is counted.
  await (await pending).release();
  const leases = [];
  for (let job = 0; job < 6; job++)
    leases.push(await acquireResources(small, { ...options, timeoutMs: 15_000 }));
  for (const lease of leases) await lease.release();
});

test("runs that write the same outputs never overlap while other checkouts use the free slots", async (t) => {
  const options = await fixture(t);
  await standardHost(options, { maxJobs: 6, maxBrowsers: 3 });
  const browser = workloadFor("browser", {});
  const run = (exclusive) => ({ ...options, exclusive, timeoutMs: 1000 });
  const first = await acquireResources(browser, run("browser:/one"));
  const other = await acquireResources(browser, run("browser:/two"));
  const { pending, reason } = await held(t, browser, {
    ...options,
    exclusive: "browser:/one",
  });
  assert.match(reason, /same checkout/);
  // Light work passes the held run as it passes any older run that does not fit.
  const light = await acquireResources(small, run(undefined));
  await first.release();
  await (await pending).release();
  await light.release();
  await other.release();
});

test("lightweight work can bypass blocked older work only three times across processes", async (t) => {
  const options = await fixture(t);
  const browser = workloadFor("browser", {});
  const first = await acquireResources(browser, options);
  const abort = new AbortController();
  let reportQueued;
  const queued = new Promise((resolve) => {
    reportQueued = resolve;
  });
  const older = acquireResources(browser, {
    ...options,
    signal: abort.signal,
    onQueued: reportQueued,
  });
  // Keep rejection handled if a failed assertion cancels the queued owner.
  older.catch(() => {});
  const moduleUrl = new URL("./resource-admission.mjs", import.meta.url).href;
  // Match both simulated memory bounds in fixture(), including in child processes.
  const script = `import {acquireResources} from ${JSON.stringify(moduleUrl)};
    try {
      const lease = await acquireResources(
        {workers:1,browsers:0,memoryGiB:0.75},
        {directory:process.argv[1],env:${JSON.stringify(options.env)},pollMs:5,timeoutMs:1000,freeMemory:()=>16*1024**3,memoryLimit:()=>16*1024**3});
      await lease.release();
      process.stdout.write('admitted');
    } catch (error) {
      if (!/deadline expired/.test(error.message)) throw error;
      process.stdout.write('queued');
    }`;
  try {
    await queued;
    for (const expected of ["admitted", "admitted", "admitted", "queued"]) {
      const result = await runCommand(
        process.execPath,
        ["--input-type=module", "-e", script, options.directory],
        { capture: true },
      );
      assert.equal(result.code, 0, result.output);
      assert.equal(result.output.trim(), expected);
    }
    // Protection does not prevent the old request progressing once it fits.
    await first.release();
    await (await older).release();
  } finally {
    abort.abort();
    await first.release();
    await (await older.catch(() => null))?.release();
  }
  assert.deepEqual(await readdir(join(options.directory, "queue")), []);
});

test("a fitting older ticket retains priority even when its owner is not polling", async (t) => {
  const options = await fixture(t);
  const queue = join(options.directory, "queue");
  await mkdir(queue, { recursive: true });
  // A waiting ticket as acquireResources publishes it, whose owner is not polling.
  await publish(join(queue, "0000000000000000-older.json"), {
    pid: process.pid,
    token: "older",
    request: small,
    active: false,
    bypasses: 0,
    policy: { capacity, maxHeavy: 3, maxRoots: 3, maxBypasses: 3 },
  });
  await assert.rejects(
    acquireResources(workloadFor("tooling", {}), {
      ...options,
      timeoutMs: 1000,
    }),
    /deadline expired/,
  );
  await rm(join(queue, "0000000000000000-older.json"));
  await (await acquireResources(small, options)).release();
});

test("another heavy request cannot bypass an unfit older request", async (t) => {
  const options = await fixture(t);
  const browser = workloadFor("browser", {});
  const first = await acquireResources(browser, options);
  const abort = new AbortController();
  let reportQueued;
  const queued = new Promise((resolve) => {
    reportQueued = resolve;
  });
  const older = acquireResources(browser, {
    ...options,
    signal: abort.signal,
    onQueued: reportQueued,
  });
  older.catch(() => {});
  try {
    await queued;
    await assert.rejects(
      acquireResources(workloadFor("dom", {}), {
        ...options,
        timeoutMs: 1000,
      }),
      /deadline expired/,
    );
  } finally {
    abort.abort();
    await first.release();
    await (await older.catch(() => null))?.release();
  }
});

test("machine low-memory settings serialize roots including lightweight work", async (t) => {
  const options = await fixture(t);
  const config = join(options.directory, "machine.json");
  await writeFile(
    config,
    JSON.stringify({
      version: 1,
      profile: "low-memory",
      reserveGiB: 3,
      maxHeavy: 1,
      maxBypasses: 3,
    }),
  );
  options.env = { ...options.env, HAPTIC_LOCAL_RESOURCE_CONFIG: config };
  const first = await acquireResources(workloadFor("dom", {}), options);
  const abort = new AbortController();
  let reportQueued;
  const queued = new Promise((resolve) => {
    reportQueued = resolve;
  });
  let admitted = false;
  const pending = acquireResources(workloadFor("browser", {}), {
    ...options,
    signal: abort.signal,
    onQueued: reportQueued,
  }).then((lease) => {
    admitted = true;
    return lease;
  });
  pending.catch(() => {});
  try {
    await Promise.race([queued, pending]);
    assert.equal(
      admitted,
      false,
      "a second heavy phase must wait for the first",
    );
    await assert.rejects(
      acquireResources(workloadFor("tooling", {}), {
        ...options,
        timeoutMs: 100,
      }),
      /deadline/,
    );
    assert.equal(admitted, false);
    await first.release();
    await (await pending).release();
  } finally {
    abort.abort();
    await first.release();
    await (await pending.catch(() => null))?.release();
  }
  assert.deepEqual(await readdir(join(options.directory, "queue")), []);
});

for (const scenario of [
  {
    name: "original headroom",
    initial: { profile: "standard", reserveGiB: 5 },
    updated: { profile: "standard", reserveGiB: 4 },
    freeGiB: 5,
    older: "build",
    first: null,
    allowLight: true,
  },
  {
    name: "original heavy-phase limit",
    initial: { profile: "low-memory" },
    updated: { profile: "standard" },
    freeGiB: 16,
    older: "browser",
    first: "dom",
    allowLight: false,
  },
  {
    name: "original zero-bypass protection",
    initial: { profile: "low-memory", maxBypasses: 0 },
    updated: { profile: "low-memory", maxBypasses: 3 },
    freeGiB: 16,
    older: "browser",
    first: "browser",
    allowLight: false,
  },
]) {
  test(`an older waiter keeps its ${scenario.name} when later callers change configuration`, async (t) => {
    const options = await fixture(t);
    const config = join(options.directory, "machine.json");
    await writeFile(
      config,
      JSON.stringify({ version: 1, ...scenario.initial }),
    );
    options.env = { ...options.env, HAPTIC_LOCAL_RESOURCE_CONFIG: config };
    options.freeMemory = () => scenario.freeGiB * 1024 ** 3;
    const first = scenario.first
      ? await acquireResources(workloadFor(scenario.first, {}), options)
      : null;
    const abort = new AbortController();
    let reportQueued;
    const queued = new Promise((resolve) => {
      reportQueued = resolve;
    });
    const older = acquireResources(workloadFor(scenario.older, {}), {
      ...options,
      signal: abort.signal,
      onQueued: reportQueued,
    });
    older.catch(() => {});
    let light;
    try {
      await queued;
      await writeFile(
        config,
        JSON.stringify({ version: 1, ...scenario.updated }),
      );
      const pending = acquireResources(workloadFor("tooling", {}), {
        ...options,
        timeoutMs: scenario.allowLight ? 3000 : 1000,
      }).then((lease) => {
        light = lease;
        return lease;
      });
      if (scenario.allowLight) {
        await pending;
      } else {
        await assert.rejects(pending, /deadline expired/);
      }
    } finally {
      abort.abort();
      await light?.release();
      await first?.release();
      await (await older.catch(() => null))?.release();
    }
    assert.deepEqual(await readdir(join(options.directory, "queue")), []);
  });
}

test("a queued browser cannot exceed the browser cap and cancellation releases its ticket", async (t) => {
  const options = await fixture(t);
  const browser = { ...small, browsers: 1 };
  const first = await acquireResources(browser, options);
  const abort = new AbortController();
  const queued = acquireResources(browser, {
    ...options,
    signal: abort.signal,
  });
  const rejection = assert.rejects(queued, /cancel/i);
  await delay(20);
  abort.abort();
  await rejection;
  await first.release();
  assert.deepEqual(await readdir(join(options.directory, "queue")), []);
});

test("memory pressure queues work until the request fits above the host reserve", async (t) => {
  const options = await fixture(t);
  let free = 4.5 * 1024 ** 3;
  let admitted = false;
  let reportQueued;
  const queued = new Promise((resolve) => {
    reportQueued = resolve;
  });
  const pending = acquireResources(small, {
    ...options,
    freeMemory: () => free,
    onQueued: reportQueued,
  }).then((lease) => {
    admitted = true;
    return lease;
  });
  await Promise.race([queued, pending]);
  assert.equal(admitted, false);
  free = 5 * 1024 ** 3;
  await (await pending).release();
});

test("admission lock owners and waiters never remove a successor's lock", async (t) => {
  const { directory } = await fixture(t);
  const lock = join(directory, "lock");
  const successor = { pid: process.pid, token: "successor" };
  await withAdmissionLock(
    directory,
    () => {},
    async () => {
      const owner = JSON.parse(await readFile(lock, "utf8"));
      assert.equal(owner.pid, process.pid);
      // A waiter judged this lock abandoned, removed it, and now holds its own.
      await writeFile(lock, JSON.stringify(successor));
    },
  );
  assert.deepEqual(JSON.parse(await readFile(lock, "utf8")), successor);
  // A waiter that read a killed owner acts only after the successor took over.
  assert.equal(await removeAbandoned(lock), false);
  assert.deepEqual(JSON.parse(await readFile(lock, "utf8")), successor);

  // A killed owner's lock and a killed remover's claim block no waiters, and
  // removing them never lets two waiters hold the lock at once.
  const killed = JSON.stringify({ pid: 2147483647, token: "killed" });
  await writeFile(lock, killed);
  await writeFile(`${lock}.claim`, killed);
  let holders = 0;
  let overlapped = false;
  await Promise.all(
    Array.from({ length: 8 }, () =>
      withAdmissionLock(
        directory,
        () => {},
        async () => {
          overlapped ||= ++holders > 1;
          await delay(10);
          holders -= 1;
        },
      ),
    ),
  );
  assert.equal(overlapped, false);
  assert.deepEqual(
    (await readdir(directory)).filter((file) => file.startsWith("lock")),
    [],
  );
});

test("abandoned tickets do not block work; an impossible request fails immediately", async (t) => {
  const options = await fixture(t);
  const first = await acquireResources(small, options);
  await first.release();
  await writeFile(
    join(options.directory, "queue", "000-dead.json"),
    JSON.stringify({ pid: 2147483647, request: small, active: true }),
  );
  const lease = await acquireResources(small, options);
  await lease.release();
  await assert.rejects(
    acquireResources({ ...small, workers: 4 }, options),
    /capacity/,
  );
});

test("separate processes share one browser budget and release all tickets", async (t) => {
  const options = await fixture(t);
  const eventsPath = join(options.directory, "events.jsonl");
  const moduleUrl = new URL("./resource-admission.mjs", import.meta.url).href;
  const script = `import {acquireResources} from ${JSON.stringify(moduleUrl)};
    import {appendFile} from 'node:fs/promises';
    import {setTimeout as delay} from 'node:timers/promises';
    const lease = await acquireResources({workers:1,browsers:1,memoryGiB:1}, {directory:process.argv[1],env:${JSON.stringify(options.env)},pollMs:5,freeMemory:()=>16*1024**3});
    await appendFile(process.argv[2], JSON.stringify({event:'start',pid:process.pid})+'\\n');
    await delay(30);
    await appendFile(process.argv[2], JSON.stringify({event:'end',pid:process.pid})+'\\n');
    await lease.release();`;
  const results = await Promise.all(
    Array.from({ length: 4 }, () =>
      runCommand(
        process.execPath,
        ["--input-type=module", "-e", script, options.directory, eventsPath],
        { capture: true },
      ),
    ),
  );
  for (const result of results) assert.equal(result.code, 0, result.output);
  let active = 0;
  const rows = (await readFile(eventsPath, "utf8"))
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  for (const row of rows) {
    active += row.event === "start" ? 1 : -1;
    assert.ok(active >= 0 && active <= 1);
  }
  assert.equal(rows.length, 8);
  assert.equal(active, 0);
  assert.deepEqual(await readdir(join(options.directory, "queue")), []);
});

test("nested commands reuse only a live lease with a matching token and sufficient capacity", async (t) => {
  const options = await fixture(t);
  const lease = await acquireResources(small, options);
  const value = JSON.stringify({ ticket: lease.ticket, token: lease.token });
  await (await claimInheritedLease(value, small)).release();
  await assert.rejects(
    claimInheritedLease(
      JSON.stringify({ ticket: lease.ticket, token: "wrong" }),
      small,
    ),
    /stale or invalid/,
  );
  await assert.rejects(
    claimInheritedLease(value, { ...small, browsers: 1 }),
    /exceeds/,
  );
  await lease.release();
  await assert.rejects(claimInheritedLease(value, small), /stale or invalid/);
});

test("nested stages reject parallel siblings and resource upgrades without waiting", async (t) => {
  const options = await fixture(t);
  const lease = await acquireResources(
    { workers: 3, browsers: 1, memoryGiB: 3 },
    options,
  );
  const value = JSON.stringify({ ticket: lease.ticket, token: lease.token });
  const first = await claimInheritedLease(value, small);
  await assert.rejects(claimInheritedLease(value, small), /Parallel nested/);
  const inherited = JSON.stringify({
    ticket: first.ticket,
    token: first.token,
    scope: first.scope,
  });
  await assert.rejects(
    claimInheritedLease(inherited, { ...small, memoryGiB: 2 }),
    /exceeds/,
  );
  const child = await claimInheritedLease(inherited, small);
  await assert.rejects(first.release(), /descendants/);
  await child.release();
  await first.release();
  await (await claimInheritedLease(value, small)).release();
  await lease.release();
});

test("native Windows state is shared across shell temporary directories", () => {
  assert.equal(
    resourceStateDirectory(
      { LOCALAPPDATA: "C:/Users/fixture/AppData/Local", TEMP: "C:/one" },
      "win32",
    ),
    resourceStateDirectory(
      { LOCALAPPDATA: "C:/Users/fixture/AppData/Local", TMP: "D:/two" },
      "win32",
    ),
  );
});

test("three independent low-memory roots serialize light and heavy work", async (t) => {
  const options = await fixture(t);
  await writeFile(
    options.env.HAPTIC_LOCAL_RESOURCE_CONFIG,
    JSON.stringify({ version: 1, profile: "low-memory" }),
  );
  const eventsPath = join(options.directory, "events.jsonl");
  const moduleUrl = new URL("./resource-admission.mjs", import.meta.url).href;
  const script = `import {acquireResources, workloadFor} from ${JSON.stringify(moduleUrl)};
    import {appendFile} from 'node:fs/promises';
    import {setTimeout as delay} from 'node:timers/promises';
    const lease = await acquireResources(workloadFor(process.argv[3], {}), {directory:process.argv[1],env:${JSON.stringify(options.env)},pollMs:5,freeMemory:()=>16*1024**3});
    await appendFile(process.argv[2], 'start\\n');
    await delay(30);
    await appendFile(process.argv[2], 'end\\n');
    await lease.release();`;
  const results = await Promise.all(
    ["tooling", "build", "unit"].map((profile) =>
      runCommand(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          script,
          options.directory,
          eventsPath,
          profile,
        ],
        { capture: true },
      ),
    ),
  );
  for (const result of results) assert.equal(result.code, 0, result.output);
  assert.equal(
    await readFile(eventsPath, "utf8"),
    "start\nend\nstart\nend\nstart\nend\n",
  );
});

test("startup reservations block bursts and unknown memory fails closed", async (t) => {
  const options = await fixture(t);
  const first = await acquireResources({ ...small, memoryGiB: 2 }, options);
  await assert.rejects(
    acquireResources(
      { ...small, memoryGiB: 2 },
      { ...options, freeMemory: () => 7 * 1024 ** 3, timeoutMs: 50 },
    ),
    /deadline/,
  );
  await first.release();
  for (const free of [0, NaN, undefined])
    await assert.rejects(
      acquireResources(small, {
        ...options,
        freeMemory: () => free,
        timeoutMs: 50,
      }),
      /deadline/,
    );
});

test("abrupt owned launcher death retains uncertain cleanup instead of freeing capacity", async (t) => {
  const options = await fixture(t);
  await mkdir(join(options.directory, "queue"));
  const ticket = join(options.directory, "queue", "000-owned.json");
  await writeFile(
    ticket,
    JSON.stringify({
      pid: 2147483647,
      active: true,
      ownershipVersion: 2,
      request: small,
    }),
  );
  await assert.rejects(
    acquireResources(small, options),
    /Uncertain owned process cleanup/,
  );
  assert.equal(JSON.parse(await readFile(ticket, "utf8")).active, true);
});
