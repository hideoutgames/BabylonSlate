import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync, spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";

async function fixture(t, action = "success", realManager = false) {
  const cwd = await mkdtemp(join(tmpdir(), "agent wait fixture "));
  await writeFile(join(cwd, ".gitignore"), "gh-state.json\n");
  await writeFile(
    join(cwd, "package.json"),
    JSON.stringify({
      scripts: {
        verify: "node fixture.mjs",
        "verify:local": "node fixture.mjs",
        test: "node fixture.mjs",
      },
    }),
  );
  await writeFile(
    join(cwd, "fixture.mjs"),
    `
import { writeFileSync } from 'node:fs';
console.log(JSON.stringify({args:process.argv.slice(2), inherited:process.env.WAIT_FIXTURE_VALUE}));
const action = process.env.WAIT_FIXTURE_ACTION;
if (action === 'large') { for (let i=0;i<5000;i++) console.log(i + ' héllo 🌍 '.repeat(20)); process.exitCode=7; }
if (action === 'fail') { console.error('fixture failure'); process.exitCode=9; }
if (action === 'change') writeFileSync('source.txt', 'changed');
if (action === 'untracked') writeFileSync('new-source.txt', 'new');
if (action === 'commit') {
  const { execFileSync } = await import('node:child_process');
  execFileSync('git', ['-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','--allow-empty','-qm','Changed head']);
}
if (action === 'slow-success') { for(let i=0;i<10;i++) { console.log('tick '+i); await new Promise(resolve=>setTimeout(resolve,100)); } }
if (action === 'tree') {
  const { spawn } = await import('node:child_process');
  const child=spawn(process.execPath,['-e',"setInterval(()=>console.log('descendant alive'),30)"],{stdio:'inherit'});
  console.log('descendant-pid='+child.pid);
  setInterval(()=>{},100);
}
if (action === 'slow') { console.log('ready-pid='+process.pid); setInterval(() => console.log('quiet heartbeat 🌍'), 30); }
if (action === 'graceful') {
  // Like a stage owner releasing its admission ticket after a cancellation.
  process.on('SIGTERM', () => setTimeout(() => { writeFileSync(process.env.WAIT_FIXTURE_MARKER, 'released'); process.exit(143); }, 1000));
  console.log('graceful-ready');
  setInterval(() => {}, 100);
}
`,
  );
  await writeFile(join(cwd, "source.txt"), "original");
  // Most cases exercise the helper's process/state contract. One case below retains real pnpm integration.
  await writeFile(
    join(cwd, "package-manager.mjs"),
    `
import { spawn } from 'node:child_process';
if (process.argv[2] !== '--reporter=append-only' || process.argv[3] !== 'run') throw new Error('Expected package-manager reporter and run');
const child = spawn(process.execPath, ['fixture.mjs', ...process.argv.slice(5)], { stdio: 'inherit' });
child.on('close', code => { process.exitCode = code ?? 1; });
`,
  );
  const git = (...args) =>
    execFileSync("git", args, { cwd, stdio: "pipe" }).toString().trim();
  git("init", "-q");
  git("add", ".");
  git(
    "-c",
    "user.name=Fixture",
    "-c",
    "user.email=fixture@example.invalid",
    "commit",
    "-qm",
    "Fixture",
  );
  let output = "";
  const env = {
    ...process.env,
    ...(realManager ? {} : { npm_execpath: join(cwd, "package-manager.mjs") }),
    WAIT_FIXTURE_ACTION: action,
    WAIT_FIXTURE_VALUE: "preserved 🌍",
  };
  const context = {
    cwd,
    env,
    write: (chunk) => {
      output += chunk;
    },
    pollMs: 30,
    discoveryMs: 250,
  };
  return { cwd, env, context, git, output: () => output };
}

async function run(options, context) {
  const { runAgentWait } = await import("./agent-wait.mjs");
  return runAgentWait(options, context);
}
// Real Git, pnpm, and fake-GitHub subprocesses need startup headroom on contended
// hosts. Deadline regressions override this budget with their own short limits.
const fixtureTimeoutMs = 60000;
const local = {
  mode: "local",
  script: "verify",
  args: [],
  timeoutMs: fixtureTimeoutMs,
};

async function waitForLog(f, pattern) {
  const deadline = Date.now() + fixtureTimeoutMs;
  while (Date.now() < deadline) {
    const firstLine = f.output().split("\n")[0];
    if (firstLine) {
      const { logPath } = JSON.parse(firstLine);
      const match = (await readFile(logPath, "utf8")).match(pattern);
      if (match) return match;
    }
    await delay(50);
  }
  assert.fail(`Fixture log did not contain ${pattern} before its startup deadline`);
}

test("targeted local verification certifies only a clean unchanged unfiltered revision", async (t) => {
  const f = await fixture(t);
  const clean = await run({ ...local, script: "verify:local" }, f.context);
  assert.equal(clean.deliveryEligible, true);
  const filtered = await run(
    { ...local, script: "verify:local", args: ["--filter", "core"] },
    f.context,
  );
  assert.equal(filtered.deliveryEligible, false);
  await writeFile(join(f.cwd, "source.txt"), "dirty");
  const dirty = await run({ ...local, script: "verify:local" }, f.context);
  assert.equal(dirty.status, "stale");
  assert.equal(dirty.deliveryEligible, false);
});

test("local preserves argument boundaries, environment, commit, and bounded output in a path with spaces", async (t) => {
  const f = await fixture(t, "success", true);
  const result = await run(
    { ...local, args: ["test filter with spaces", "🌍", "--reporter=dot"] },
    f.context,
  );
  assert.equal(result.status, "success");
  assert.equal(result.exitCode, 0);
  assert.equal(result.commitSha, f.git("rev-parse", "HEAD"));
  assert.equal(result.deliveryEligible, false); // Forwarded filters cannot certify full verification.
  assert.equal(result.initialState.digest, result.finalState.digest);
  assert.ok(Buffer.byteLength(f.output()) < 1024);
  assert.equal(f.output().trim().split("\n").length, 2);
  const log = await readFile(result.logPath, "utf8");
  const actual = JSON.parse(
    log.split("\n").find((line) => line.startsWith('{"args":')),
  );
  assert.deepEqual(actual.args, [
    "test filter with spaces",
    "🌍",
    "--reporter=dot",
  ]);
  assert.equal(actual.inherited, "preserved 🌍");
  assert.equal(
    JSON.parse(await readFile(result.resultPath, "utf8")).exitCode,
    0,
  );
});

test("missing package-manager entry point reports a prerequisite failure", async (t) => {
  const f = await fixture(t);
  f.env.npm_execpath = join(f.cwd, "missing pnpm.cjs");
  const result = await run(local, f.context);
  assert.equal(result.status, "failure");
  assert.notEqual(result.exitCode, 0);
  assert.match(result.message, /pnpm|package.manager/i);
});

test("other scripts do not qualify as full verification", async (t) => {
  const f = await fixture(t);
  const result = await run({ ...local, script: "test", args: ["fixture.mjs"] }, f.context);
  assert.equal(result.status, "success");
  assert.equal(result.deliveryEligible, false);
});

for (const [name, args] of [
  ["no arguments", []],
  ["only options", ["--reporter=dot"]],
]) {
  test(`local test with ${name} refuses to run the whole suite and starts nothing`, async (t) => {
    const f = await fixture(t);
    const result = await run({ ...local, script: "test", args }, f.context);
    assert.equal(result.status, "failure");
    assert.notEqual(result.exitCode, 0);
    assert.equal(
      result.message,
      "No test files given: pass explicit paths; an empty list would run the whole suite.",
    );
    assert.doesNotMatch(await readFile(result.logPath, "utf8"), /\{"args":/);
  });
}

for (const action of ["change", "untracked", "commit"]) {
  test(`${action} source invalidates a passing full verification`, async (t) => {
    const f = await fixture(t, action);
    const result = await run(local, f.context);
    assert.equal(result.status, "stale");
    assert.equal(result.deliveryEligible, false);
    assert.notEqual(result.exitCode, 0);
    if (action === "commit")
      assert.notEqual(result.initialState.commit, result.finalState.commit);
    else assert.notEqual(result.initialState.digest, result.finalState.digest);
  });
}

test("an initially dirty tree cannot certify a committed PR head even if unchanged", async (t) => {
  const f = await fixture(t);
  await writeFile(join(f.cwd, "source.txt"), "dirty");
  const result = await run(local, f.context);
  assert.equal(result.deliveryEligible, false);
  assert.equal(result.status, "stale");
});

test("cancellation stops descendants but leaves an unrelated process alive", async (t) => {
  const f = await fixture(t, "tree");
  const unrelated = spawn(process.execPath, ["-e", "setInterval(()=>{},100)"], {
    stdio: "ignore",
  });
  t.after(() => unrelated.kill());
  const controller = new AbortController();
  t.after(() => controller.abort());
  const pending = run(local, { ...f.context, signal: controller.signal });
  for (let i = 0; !f.output() && i < 100; i++) await delay(10);
  const { logPath } = JSON.parse(f.output());
  let pid;
  for (let i = 0; !pid && i < 150; i++) {
    pid = (await readFile(logPath, "utf8")).match(/descendant-pid=(\d+)/)?.[1];
    await delay(20);
  }
  assert.ok(pid, "fixture descendant launched");
  controller.abort();
  assert.equal((await pending).status, "cancellation");
  assert.throws(() => process.kill(Number(pid), 0), { code: "ESRCH" });
  assert.doesNotThrow(() => process.kill(unrelated.pid, 0));
});

test("cancellation lets an owned process finish its cleanup before escalating", async (t) => {
  const f = await fixture(t, "graceful");
  const markers = await mkdtemp(join(tmpdir(), "agent wait cleanup "));
  t.after(() => rm(markers, { recursive: true, force: true }));
  const marker = join(markers, "released");
  const controller = new AbortController();
  t.after(() => controller.abort());
  const pending = run(local, {
    ...f.context,
    env: { ...f.env, WAIT_FIXTURE_MARKER: marker },
    signal: controller.signal,
  });
  await waitForLog(f, /graceful-ready/);
  controller.abort();
  assert.equal((await pending).status, "cancellation");
  // A SIGKILL during cleanup would strand the owner's admission ticket.
  assert.equal(await readFile(marker, "utf8"), "released");
});

test("deadline terminates a slow owned process and cannot pass", async (t) => {
  const f = await fixture(t, "slow");
  const controller = new AbortController();
  t.after(() => controller.abort());
  const realSetTimeout = globalThis.setTimeout;
  let expire;
  t.mock.method(globalThis, "setTimeout", (callback, ms, ...args) => {
    // Control only the operation's deadline. Process cleanup timers and the
    // separately bounded final Git snapshot continue to use real time.
    if (ms === fixtureTimeoutMs) expire = () => callback(...args);
    return realSetTimeout(callback, ms, ...args);
  });
  const pending = run(local, { ...f.context, signal: controller.signal });
  const [, pid] = await waitForLog(f, /ready-pid=(\d+)/);
  assert.doesNotThrow(() => process.kill(Number(pid), 0));
  assert.equal(typeof expire, "function", "the configured deadline must be scheduled");
  // Initial Git capture and the owned process are ready before time expires.
  expire();
  const result = await pending;
  assert.equal(result.status, "timeout");
  assert.equal(result.exitCode, 124);
  assert.ok(result.finalState, "capture the final tree after deadline cleanup");
  assert.throws(() => process.kill(Number(pid), 0), { code: "ESRCH" });
});

const goodRun = {
  databaseId: 100,
  headSha: "a".repeat(40),
  event: "pull_request",
  status: "completed",
  conclusion: "success",
  url: "https://example.invalid/runs/100",
  createdAt: "2026-09-07T00:00:00Z",
  attempt: 1,
};
const jobs = [
  "static",
  "unit-packages",
  "unit-editor-logic",
  "unit-editor-dom",
  "unit",
  ...Array.from({ length: 8 }, (_, i) => `e2e (${i + 1})`),
].map((name) => ({ name, status: "completed", conclusion: "success" }));
/** The run's jobs with one of them replaced, or left out when `patch` is null. */
const jobsWith = (name, patch) =>
  jobs.flatMap((job) =>
    job.name !== name ? [job] : patch ? [{ ...job, ...patch }] : [],
  );
async function github(t, scenario = {}) {
  const f = await fixture(t);
  const fake = join(f.cwd, "fake gh.mjs");
  await writeFile(
    fake,
    `
import { readFileSync, writeFileSync, appendFileSync } from 'node:fs';
const scenario = JSON.parse(process.env.WAIT_GH_SCENARIO);
const args = process.argv.slice(2);
appendFileSync('gh-calls.jsonl', JSON.stringify(args)+'\\n');
let state; try { state=JSON.parse(readFileSync('gh-state.json','utf8')); } catch { state={}; }
const key=args.slice(0,2).join(' '); state[key]=(state[key]||0)+1;
writeFileSync('gh-state.json',JSON.stringify(state));
let value;
if(key==='pr view') value={headRefOid:scenario.changedHead && state[key]>1 ? 'b'.repeat(40) : '${goodRun.headSha}',headRefName:scenario.branch || 'feature',isDraft:!!scenario.draft};
else if(key==='pr list') value=(scenario.slots || [[]])[Math.min(state[key]-1,(scenario.slots || [[]]).length-1)];
else if(key==='run list') {
 if(args[args.indexOf('--branch')+1] !== (scenario.branch || 'feature')) throw Error('branch corrupted');
 value=scenario.missing || (scenario.discover && state[key]===1) ? [] : [ {...${JSON.stringify(goodRun)},...scenario.run,...(scenario.superseded && state[key]>1 ? {databaseId:101} : {})} ];
}
else if(key==='run watch') {
 if(JSON.stringify(args.slice(2))!==JSON.stringify(['100','--exit-status','--interval','60'])) throw Error('wrong watch arguments');
 console.log('watch output'); process.exit(scenario.watchCode || 0);
}
else if(key==='run view') value={...${JSON.stringify(goodRun)},jobs:${JSON.stringify(jobs)},...scenario.run,...(scenario.missingJob ? {jobs:[]} : {}),...(scenario.rerun ? {attempt:2} : {})};
else throw Error('Unexpected gh call: '+JSON.stringify(args));
if(scenario.splitUnicode && key==='pr view') {
 const bytes=Buffer.from(JSON.stringify(value)); const cut=bytes.indexOf(Buffer.from('🌍'))+2;
 process.stdout.write(bytes.subarray(0,cut)); await new Promise(resolve=>setTimeout(resolve,30)); process.stdout.write(bytes.subarray(cut));
} else console.log(JSON.stringify(value));
`,
  );
  f.env.WAIT_GH_SCENARIO = JSON.stringify(scenario);
  f.context.gh = [process.execPath, fake];
  return f;
}

test("CI discovers a delayed Verify run, watches once, and returns its identity", async (t) => {
  const f = await github(t, { discover: true });
  f.context.discoveryMs = fixtureTimeoutMs;
  const result = await run(
    { mode: "ci", pr: 42, timeoutMs: fixtureTimeoutMs },
    f.context,
  );
  assert.equal(result.status, "success");
  assert.equal(result.runId, 100);
  assert.equal(result.commitSha, goodRun.headSha);
  assert.equal(result.runUrl, goodRun.url);
  const calls = (await readFile(join(f.cwd, "gh-calls.jsonl"), "utf8"))
    .trim()
    .split("\n")
    .map(JSON.parse);
  assert.equal(
    calls.filter((c) => c[0] === "run" && c[1] === "watch").length,
    1,
  );
  assert.ok(
    calls.some(
      (c) =>
        c.includes("verify.yml") &&
        c.includes("pull_request") &&
        c.includes(goodRun.headSha),
    ),
  );
  assert.ok(Buffer.byteLength(f.output()) < 1024);
});

for (const [name, scenario, status] of [
  ["failure", { run: { conclusion: "failure" }, watchCode: 1 }, "failure"],
  [
    "cancelled",
    { run: { conclusion: "cancelled" }, watchCode: 1 },
    "cancellation",
  ],
  ["skipped", { run: { conclusion: "skipped" } }, "failure"],
  ["draft", { draft: true }, "failure"],
  ["missing", { missing: true }, "timeout"],
  ["superseded", { superseded: true }, "stale"],
  ["changed head", { changedHead: true }, "stale"],
  ["rerun attempt", { rerun: true }, "stale"],
  ["missing jobs", { missingJob: true }, "failure"],
  [
    "skipped job",
    {
      run: {
        jobs: jobs.map((job) =>
          job.name === "static" ? { ...job, conclusion: "skipped" } : job,
        ),
      },
    },
    "failure",
  ],
  // The unit check answers for its parts on GitHub; the helper reads each part itself. These runs report success and
  // a passed `unit` job, which only a part's own job contradicts.
  [
    "failed unit part under a passed unit check",
    { run: { jobs: jobsWith("unit-editor-dom", { conclusion: "failure" }) } },
    "failure",
  ],
  [
    "cancelled unit part under a passed unit check",
    { run: { jobs: jobsWith("unit-packages", { conclusion: "cancelled" }) } },
    "failure",
  ],
  [
    "unit part still running under a passed unit check",
    {
      run: {
        jobs: jobsWith("unit-editor-logic", {
          status: "in_progress",
          conclusion: null,
        }),
      },
    },
    "failure",
  ],
  [
    "missing unit part",
    { run: { jobs: jobsWith("unit-editor-logic", null) } },
    "failure",
  ],
  ["missing unit check", { run: { jobs: jobsWith("unit", null) } }, "failure"],
  ["wrong event", { run: { event: "push" } }, "timeout"],
  ["timed out", { run: { conclusion: "timed_out" } }, "timeout"],
  ["watch failure", { watchCode: 1 }, "failure"],
]) {
  test(`CI ${name} cannot produce success`, async (t) => {
    const f = await github(t, scenario);
    const result = await run(
      { mode: "ci", pr: 42, timeoutMs: fixtureTimeoutMs },
      f.context,
    );
    assert.equal(result.status, status);
    assert.notEqual(result.exitCode, 0);
  });
}

test("CI names the unit part that failed and the unit check that failed with it", async (t) => {
  const f = await github(t, {
    watchCode: 1,
    run: {
      conclusion: "failure",
      jobs: jobsWith("unit", { conclusion: "failure" }).map((job) =>
        job.name === "unit-editor-dom" ? { ...job, conclusion: "failure" } : job,
      ),
    },
  });
  const result = await run(
    { mode: "ci", pr: 42, timeoutMs: fixtureTimeoutMs },
    f.context,
  );
  assert.equal(result.status, "failure");
  assert.equal(
    result.message,
    "Verify did not complete successfully: unit-editor-dom: failure, unit: failure.",
  );
  // The result on screen ends with the same line, so the part is named without opening the log.
  assert.match(f.output(), /unit-editor-dom: failure, unit: failure\.\n$/);
});

test("CI names a required job the run lacks and one that has not finished", async (t) => {
  const f = await github(t, {
    run: {
      jobs: jobsWith("unit-packages", null).map((job) =>
        job.name === "e2e (6)"
          ? { ...job, status: "in_progress", conclusion: null }
          : job,
      ),
    },
  });
  const result = await run(
    { mode: "ci", pr: 42, timeoutMs: fixtureTimeoutMs },
    f.context,
  );
  assert.equal(result.status, "failure");
  assert.equal(
    result.message,
    "Verify contains missing, skipped, or unsuccessful jobs: unit-packages: missing, e2e (6): in_progress.",
  );
});

test("slot waits until fewer than four other non-draft main PRs remain, excluding self and 271", async (t) => {
  const f = await github(t, {
    slots: [
      [
        { number: 1, isDraft: false },
        { number: 2, isDraft: false },
        { number: 3, isDraft: false },
        { number: 4, isDraft: false },
        { number: 42, isDraft: false },
        { number: 271, isDraft: false },
      ],
      [
        { number: 1, isDraft: false },
        { number: 2, isDraft: true },
        { number: 3, isDraft: false },
        { number: 4, isDraft: false },
        { number: 42, isDraft: false },
        { number: 271, isDraft: false },
      ],
    ],
  });
  const result = await run(
    { mode: "slot", pr: 42, timeoutMs: fixtureTimeoutMs },
    f.context,
  );
  assert.equal(result.status, "success");
  assert.equal(result.otherReadyPrs, 3);
  const calls = (await readFile(join(f.cwd, "gh-calls.jsonl"), "utf8"))
    .trim()
    .split("\n")
    .map(JSON.parse);
  assert.equal(calls.filter((c) => c[0] === "pr" && c[1] === "list").length, 2);
  assert.ok(
    calls.some(
      (c) => c.includes("--base") && c.includes("main") && c.includes("open"),
    ),
  );
});

test("missing GitHub CLI is a bounded launch failure", async (t) => {
  const f = await fixture(t);
  const result = await run(
    { mode: "ci", pr: 42, timeoutMs: fixtureTimeoutMs },
    { ...f.context, gh: [join(f.cwd, "missing-gh")] },
  );
  assert.equal(result.status, "failure");
  assert.equal(result.exitCode, 127);
  assert.match(result.message, /Cannot launch/);
});

test("occupied slots expire rather than granting capacity", async (t) => {
  const f = await github(t, {
    slots: [
      [
        { number: 1, isDraft: false },
        { number: 2, isDraft: false },
        { number: 3, isDraft: false },
        { number: 4, isDraft: false },
      ],
    ],
  });
  const result = await run(
    { mode: "slot", pr: 42, timeoutMs: 1200 },
    f.context,
  );
  assert.equal(result.status, "timeout");
});

test("CLI validates modes and forwards literal arguments only after the separator", async () => {
  const { parseArgs } = await import("./agent-wait.mjs");
  assert.deepEqual(
    parseArgs([
      "local",
      "--script",
      "test",
      "--timeout-seconds",
      "4",
      "--",
      "--filter",
      "a b",
    ]),
    {
      mode: "local",
      script: "test",
      timeoutMs: 4000,
      args: ["--filter", "a b"],
    },
  );
  assert.equal(parseArgs(["ci", "--pr", "42"]).timeoutMs, 7200000);
  for (const args of [
    [],
    ["ci", "--pr", "0"],
    ["local", "--script", "test", "--timeout-seconds", "NaN"],
    ["slot", "--pr", "42", "--", "extra"],
  ])
    assert.throws(() => parseArgs(args));
});
