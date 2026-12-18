/**
 * Change together with measured rollout evidence and required GitHub check contexts. `agent:wait ci` and distribution
 * preflight wait for every job here; branch protection does not yet require `e2e (6)`.
 */
export const verificationPolicy = { e2eShards: 6, readyPrSlots: 4 };
export const requiredVerifyJobs = [
  "static",
  "unit",
  ...Array.from(
    { length: verificationPolicy.e2eShards },
    (_, i) => `e2e (${i + 1})`,
  ),
];
