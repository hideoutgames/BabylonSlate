import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { parse } from "yaml";
import { MAX_ATTEMPTS, main, retryDecision } from "./webkit-smoke-retry.mjs";

const NOT_ACQUIRED = [
  { annotation_level: "failure", message: "The job was not acquired by Runner of type hosted even after multiple attempts" },
  { annotation_level: "notice", message: "Due to capacity constraints, jobs targeting macOS arm64 runners may experience longer queue times." },
];

/** A repository whose WebKit Smoke run 7 ended as `state` says; `asked` collects the paths read and written. */
function repository({ conclusion = "failure", newest = 7, jobs = [{ id: 70, name: "webkit", conclusion: "cancelled" }], annotations = { 70: NOT_ACQUIRED } } = {}) {
  const asked = [];
  const api = async (path, method = "GET") => {
    asked.push(`${method} ${path}`);
    if (method === "POST") return null;
    if (path === "actions/runs/7") return { id: 7, workflow_id: 3, head_branch: "main", conclusion };
    if (path === "actions/workflows/3/runs?branch=main&per_page=1") return { workflow_runs: [{ id: newest }] };
    if (/^actions\/runs\/7\/attempts\/\d+\/jobs/.test(path)) return { jobs };
    const job = /^check-runs\/(\d+)\/annotations/.exec(path)?.[1];
    if (job) return annotations[job] ?? [];
    throw new Error(`unexpected ${path}`);
  };
  return { api, asked };
}

const decide = (state, runAttempt = 1) => retryDecision({ runId: 7, runAttempt, api: repository(state).api });

test("a run whose job no runner took starts again", async () => {
  assert.deepEqual(await decide(), { retry: true, reason: "no runner took webkit" });
  // Its second attempt too.
  assert.equal((await decide({}, 2)).retry, true);
});

test("a run keeps its result when its tests ran, when it passed, and when it has no attempt left", async () => {
  // A failing test leaves steps and no such annotation.
  const failed = await decide({ jobs: [{ id: 70, name: "webkit", conclusion: "failure" }], annotations: { 70: [{ message: "Process completed with exit code 1." }] } });
  assert.deepEqual(failed, { retry: false, reason: "the job webkit ran and ended as failure" });
  // Cancelled by a person or a newer push: cancelled, with no annotation of a runner that never came.
  assert.equal((await decide({ annotations: {} })).retry, false);
  assert.equal((await decide({ conclusion: "success", jobs: [{ id: 70, name: "webkit", conclusion: "success" }] })).retry, false);
  assert.equal((await decide({}, MAX_ATTEMPTS)).retry, false);
  assert.equal(MAX_ATTEMPTS, 3);
});

test("an older run is left alone: starting it again would cancel the newer commit's run", async () => {
  assert.deepEqual(await decide({ newest: 8 }), { retry: false, reason: "a newer run of the workflow has taken its place" });
});

test("every job that did not end well must be one no runner took", async () => {
  const jobs = [{ id: 70, name: "webkit", conclusion: "cancelled" }, { id: 71, name: "other", conclusion: "failure" }, { id: 72, name: "done", conclusion: "success" }];
  assert.equal((await decide({ jobs, annotations: { 70: NOT_ACQUIRED, 71: [] } })).retry, false);
  assert.deepEqual(await decide({ jobs, annotations: { 70: NOT_ACQUIRED, 71: NOT_ACQUIRED } }), { retry: true, reason: "no runner took webkit, other" });
});

test("the script starts the failed jobs again once, and only when it decided to", async () => {
  const response = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
  const calls = [];
  const fetchFor = (state) => {
    const { api } = repository(state);
    return async (url, { method }) => {
      const path = url.replace("https://api.example/repos/owner/name/", "");
      calls.push(`${method} ${path}`);
      return method === "POST" ? response({}, 201) : response(await api(path));
    };
  };
  const env = { RUN_ID: "7", RUN_ATTEMPT: "1", GITHUB_REPOSITORY: "owner/name", GITHUB_TOKEN: "token", GITHUB_API_URL: "https://api.example" };
  const said = [];
  await main(env, { log: (line) => said.push(line), fetch: fetchFor({}) });
  assert.deepEqual(calls.filter((call) => call.startsWith("POST")), ["POST actions/runs/7/rerun-failed-jobs"]);
  assert.deepEqual(said, ["Starting the run again: no runner took webkit."]);
  calls.length = 0;
  await main(env, { log: () => {}, fetch: fetchFor({ newest: 8 }) });
  assert.deepEqual(calls.filter((call) => call.startsWith("POST")), []);
  await assert.rejects(main({ ...env, RUN_ID: "" }, { log: () => {}, fetch: fetchFor({}) }), /RUN_ID/);
});

test("the workflow follows WebKit Smoke on main, holds no more than it needs, and gives the run three attempts", async () => {
  const workflow = parse(await readFile(new URL("../.github/workflows/webkit-smoke-retry.yml", import.meta.url), "utf8"));
  const smoke = parse(await readFile(new URL("../.github/workflows/webkit-smoke.yml", import.meta.url), "utf8"));
  assert.deepEqual(workflow.on, { workflow_run: { workflows: [smoke.name], types: ["completed"], branches: ["main"] } });
  assert.deepEqual(workflow.permissions, {});
  const job = workflow.jobs.retry;
  assert.deepEqual(Object.keys(workflow.jobs), ["retry"]);
  assert.deepEqual(job.permissions, { actions: "write", checks: "read", contents: "read" });
  assert.equal(job["runs-on"], "ubuntu-latest");
  // The condition, as GitHub evaluates it.
  const runs = (conclusion, run_attempt) => new Function("github", `return (${job.if.replace(/([=!])=/g, "$1==")});`)({ event: { workflow_run: { conclusion, run_attempt } } });
  assert.deepEqual([runs("failure", 1), runs("cancelled", 2), runs("success", 1), runs("failure", MAX_ATTEMPTS)], [true, true, false, false]);
  const [checkout, script] = job.steps;
  assert.match(checkout.uses, /^actions\/checkout@[a-f0-9]{40}$/);
  assert.equal(checkout.with["persist-credentials"], false);
  assert.equal(checkout.with["sparse-checkout"], "scripts/webkit-smoke-retry.mjs");
  assert.equal(script.run, "node scripts/webkit-smoke-retry.mjs");
  // The run's id and attempt reach the script as values, never as text of the command.
  assert.deepEqual(script.env, { GITHUB_TOKEN: "${{ github.token }}", RUN_ID: "${{ github.event.workflow_run.id }}", RUN_ATTEMPT: "${{ github.event.workflow_run.run_attempt }}" });
});
