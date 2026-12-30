# One set of transform functions for what runs every tick

Branch `agent/per-tick-shared-s9e5`, cut from `ebeba7f663`. Two commits: `4d1050570b` (the six paths that cost the same) and `0c7e1d8536` (a Cable's and a Dynamic Mesh's point). Only this file came after them.

**All eight paths give the same numbers to the last bit, and none costs measurably more but the Cable's point, by about 1 ns a call.**

## Timing

Nanoseconds a call, lowest and median of 14 runs a side, plain Node 22, old and new taken in turn, with the package's own `measure` scripts. This container is not a quiet machine, so read differences of 1 to 3 percent as noise.

| Path | Main | Both commits |
| --- | --- | --- |
| Compose a pose, uniform | 33.2, 36.8 | 34.1, 36.8 |
| Compose a pose, sheared | 584, 601 | 589, 602 |
| Relative pose | 41.9, 43.8 | 41.6, 43.2 |
| `rotateVector` | 10.0, 10.3 | 10.1, 10.4 |
| `rotateQuatVec` | 9.2, 9.4 | 9.3, 9.5 |
| `multiplyQuat` | 13.2, 13.2 | 9.6, 10.1 |
| Cable's point | 11.9, 12.1 | 12.7, 13.1 |
| Dynamic Mesh's point | 13.1, 13.4 | 13.3, 13.6 |

**How the two points became as fast.** Medians of 8 runs of the patch as it was, and 14 of the later forms:

| Form | Cable | Dynamic Mesh |
| --- | --- | --- |
| Main | 12.0 | 13.3 |
| The patch: a flag chooses whether the position is added first or last | 19.6 | 20.2 |
| Without the flag | 15.0 | 13.4 |
| Without the flag, and the Cable's object made in the call (committed) | 13.1 | 13.6 |

`transformPointInto` only adds the position first, as both callers always did. The script host's `transformPoint` adds it last, which rounds differently. It keeps its own two lines over the shared `rotateVector`, was not timed, and is the one part of the patch left out.

## The same numbers

- The bundles of main and of this branch were run side by side on 200,000 random inputs for each of seven functions, zeros of either sign and rotations of other lengths among them: no bit differs. That comparison is not in the repository.
- Tests, with their times:

| Test | Time |
| --- | --- |
| `raw-quaternion.test.ts`: every former copy's numbers to the last bit | 60 ms |
| `raw-quaternion.test.ts`: the two rotations differ for other lengths than 1 | 1 ms |
| `actor-world-transform.test.ts`: the former point copies' numbers to the last bit | 14 ms |
| `actor-world-transform.test.ts`: scales, then turns, then moves | under 1 ms |

## Checks

- Unit tests: 2,753 passed, 31 skipped, in 202 files: `physics`, the runtime tests that use the changed files or play a world, the root motion, the Prefab preview and the three always-run files.
- Browser: `p7-physics`, `ragdoll`, `movement-slopes`, `water`, `water-depth`, `water-coverage` and `simulation-play`: 19 passed, 1 skipped (20 sequential Simulation cycles). In Chromium 159, older than the version the repository pins. No browser spec draws a Cable.
- Type checks of `core`, `physics`, `runtime` and the editor pass. ESLint: no errors. Tooling tests: 283 passed. Hygiene: no violations.

The work was done directly, without sub-agents.
