/**
 * Change together with measured rollout evidence and required GitHub check contexts. `agent:wait ci` and distribution
 * preflight wait for every job here. Branch protection requires `static`, `unit` and `e2e (1)` to `e2e (5)`: not yet
 * `e2e (6)` to `e2e (8)`, and never a unit part, which `unit` answers for.
 *
 * `unitParts` are the parts of the unit work, in the order `pnpm test:coverage` runs them. Verify runs each in a job
 * of its own, `unit-<part>` with `pnpm test:coverage --part=<part>`, and its `unit` job needs them all and succeeds
 * only when every one did (`scripts/verify-unit-gate.mjs`).
 */
export const verificationPolicy = {
  e2eShards: 8,
  readyPrSlots: 4,
  unitParts: ["packages", "editor-logic", "editor-dom"],
};
export const unitPartJobs = verificationPolicy.unitParts.map(
  (part) => `unit-${part}`,
);
export const requiredVerifyJobs = [
  "static",
  ...unitPartJobs,
  "unit",
  ...Array.from(
    { length: verificationPolicy.e2eShards },
    (_, i) => `e2e (${i + 1})`,
  ),
];
