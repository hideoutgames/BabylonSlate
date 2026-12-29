# The Feature Test's Stumbler walks off its floor

Branch `agent/feature-test-stumbler-s9e2`, cut from `b936b85085`. The fix is `3e2b38db3e`; only this file came after it.

## Cause

The fault is in the starter, not the engine. When a ragdoll is turned off, the engine stands the actor up where its hips lie, which is its documented behaviour. The Stumbler never went back, so the sideways slide of each fall added up until it left the floor of its zone, 8 m to the side of its place.

## Confirmed without a browser

The Class from the generated project and its real floor ran alone in the runtime, with real physics. The headless runs have no Model, so the skeleton is a stand-in.

| Stand-in skeleton | Sideways movement per round | Result |
| --- | --- | --- |
| Upright, as the gate uses it | 0 | still on its place sideways after 119 rounds (300 s); the gate could not see the fault |
| Each bone 5 cm further to one side | about 24 cm | fell after 33 rounds (83 s) |
| 15 cm | about 16 cm | fell after 47 rounds (118 s) |
| 30 cm | about 14 cm | fell after 55 rounds (138 s) |

Each fall ended in the reported assertion, "The Stumbler did not stand up on the ground". The upright row also shows that standing up adds no sideways bias of its own.

The lean is chosen, not measured from the Mannequin, so the rates differ from the reported 10 cm a round. Why the real body always falls to the same side was not looked for.

## Fix

In `apps/editor/src/lib/feature-test/physics.ts`, `FT_PhysStumbler` keeps where it was placed in a new variable, Origin, at Begin Play. After each round's checks it returns there with Set Actor Location. The Root Motion Rogue in `FT_Animation` already does the same. No assertion was weakened and no engine code changed.

**What a player sees:** the Stumbler jumps back to its place at the end of each round, by up to about a metre. Before, it walked back only part of the way. Walking it home would avoid the jump but needs steering and a new end condition for the round.

The graph has four more nodes, one of which runs once and three once per round. The performance baseline should not notice.

## Test

"starts every round of the Stumbler on its place, however far it fell to one side", in `project-service.feature-test.test.ts`: 40 rounds with the 5 cm lean, no diagnostic, and never more than 10 cm from its place at the start of a round. It takes about 0.8 s. Without the fix it fails on the reported assertion.

## Checks

- Feature Test gate and the three always-run files: 113 passed in 4 files.
- Type check of the editor's four programs: passes. ESLint on the changed files: no errors.
- All tooling tests: 283 passed. Hygiene: no violations.
- Not run: the scene in a browser for the four minutes the fault needs, on the desktop or the iPad.

The work was done directly, without sub-agents: it is one graph and one test.
