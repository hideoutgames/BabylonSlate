import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { unitPartJobs } from "./verification-policy.mjs";

/**
 * Verify's `unit` job: the required check that answers for the whole unit work, which runs as the jobs of
 * `unitPartJobs`. The job needs them all, runs whatever they ended as and passes its `needs` context here as JSON
 * (`NEEDS`). GitHub counts a skipped required check as passed, so no result of a part may pass through: a part that
 * failed, was cancelled, was skipped or is not among the needs fails this job, and so does a need that is no unit part.
 *
 * Runs on the runner's preinstalled Node, before any install: Node built-ins only.
 */
export function unitGate(needs, parts = unitPartJobs) {
  const known = needs && typeof needs === "object" && !Array.isArray(needs);
  const result = (job) =>
    known && Object.hasOwn(needs, job)
      ? String(needs[job]?.result ?? "unknown")
      : "missing";
  const results = parts.map((job) => ({ job, result: result(job) }));
  for (const job of known ? Object.keys(needs) : [])
    if (!parts.includes(job)) results.push({ job, result: "not a unit part" });
  const failed = results.filter(({ result }) => result !== "success");
  return { results, passed: parts.length > 0 && failed.length === 0, failed };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  let needs;
  try {
    needs = JSON.parse(process.env.NEEDS ?? "");
  } catch {
    needs = undefined;
  }
  const gate = unitGate(needs);
  for (const { job, result } of gate.results)
    process.stdout.write(`${job}: ${result}\n`);
  if (!gate.passed) {
    process.stderr.write(
      `The unit work did not pass: ${gate.failed.map(({ job, result }) => `${job} (${result})`).join(", ")}.\n`,
    );
    process.exitCode = 1;
  }
}
