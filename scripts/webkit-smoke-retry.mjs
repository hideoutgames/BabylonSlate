#!/usr/bin/env node
// Starts a WebKit Smoke run again when GitHub gave its job no runner.
//
// GitHub cancels a job that no hosted runner takes within about fifteen minutes, with the annotation matched below. macOS
// runners are short at times, so a run ended that way without any step having started. Only such a run is started
// again: one whose tests ran keeps the result it has.

import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";

/** The annotation GitHub puts on a job no runner took. */
export const NOT_ACQUIRED = /was not acquired by Runner/i;
/** The attempts a run gets in all: its own and two more. */
export const MAX_ATTEMPTS = 3;

const ENDED_WELL = new Set(["success", "skipped", "neutral"]);

/**
 * Whether to start the run again, and why or why not. `api(path)` reads a path under the repository's API.
 * A run is started again only when it is the newest of its workflow on its branch (starting an older one would cancel
 * a newer commit's run, which shares its concurrency group), it has attempts left, and every job that did not end well
 * was one no runner took.
 */
export async function retryDecision({ runId, runAttempt, api }) {
  if (!(runAttempt < MAX_ATTEMPTS)) return { retry: false, reason: `attempt ${runAttempt} is the last one` };
  const run = await api(`actions/runs/${runId}`);
  if (run.conclusion === "success") return { retry: false, reason: "the run passed" };
  const branch = encodeURIComponent(run.head_branch ?? "");
  const newest = (await api(`actions/workflows/${run.workflow_id}/runs?branch=${branch}&per_page=1`)).workflow_runs?.[0];
  if (newest?.id !== run.id) return { retry: false, reason: "a newer run of the workflow has taken its place" };
  const { jobs = [] } = await api(`actions/runs/${runId}/attempts/${runAttempt}/jobs?per_page=100`);
  const unfinished = jobs.filter((job) => !ENDED_WELL.has(job.conclusion));
  if (unfinished.length === 0) return { retry: false, reason: "no job of the attempt failed" };
  for (const job of unfinished) {
    const annotations = await api(`check-runs/${job.id}/annotations?per_page=100`);
    if (!annotations.some((annotation) => NOT_ACQUIRED.test(annotation.message ?? ""))) {
      return { retry: false, reason: `the job ${job.name} ran and ended as ${job.conclusion}` };
    }
  }
  return { retry: true, reason: `no runner took ${unfinished.map((job) => job.name).join(", ")}` };
}

/** Reads and writes the repository's API with the workflow's token. */
export function repositoryApi({ repository, token, apiUrl = "https://api.github.com", fetch = globalThis.fetch }) {
  return async (path, method = "GET") => {
    const response = await fetch(`${apiUrl}/repos/${repository}/${path}`, {
      method,
      headers: { accept: "application/vnd.github+json", authorization: `Bearer ${token}`, "x-github-api-version": "2022-11-28" },
    });
    if (!response.ok) throw new Error(`${method} ${path} answered ${response.status}`);
    return response.status === 204 || method !== "GET" ? null : response.json();
  };
}

/** Decides, says which, and starts the run's failed jobs again when it should. */
export async function main(env = process.env, { log = console.log, fetch = globalThis.fetch } = {}) {
  const runId = Number(env.RUN_ID), runAttempt = Number(env.RUN_ATTEMPT);
  // An empty value is 0 as a number, which names no run.
  if (!(Number.isInteger(runId) && runId > 0) || !(Number.isInteger(runAttempt) && runAttempt > 0) || !env.GITHUB_REPOSITORY || !env.GITHUB_TOKEN) {
    throw new Error("RUN_ID, RUN_ATTEMPT, GITHUB_REPOSITORY and GITHUB_TOKEN are needed.");
  }
  const api = repositoryApi({ repository: env.GITHUB_REPOSITORY, token: env.GITHUB_TOKEN, apiUrl: env.GITHUB_API_URL || undefined, fetch });
  const decision = await retryDecision({ runId, runAttempt, api });
  log(`${decision.retry ? "Starting the run again" : "Leaving the run as it is"}: ${decision.reason}.`);
  if (decision.retry) await api(`actions/runs/${runId}/rerun-failed-jobs`, "POST");
  return decision;
}

function runsAsScript() {
  if (!process.argv[1]) return false;
  try {
    return import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;
  } catch {
    return false;
  }
}

if (runsAsScript()) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
