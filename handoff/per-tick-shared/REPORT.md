# One set of transform functions for what runs every tick

Branch `agent/per-tick-shared-s9e5`, cut from `ebeba7f663`. Checked at `e0dadcc84f`; only this file came after it. The third to seventh commits are the review's points.

**Every path gives the numbers it gave before, to the last bit. A Cable's walk makes no object at any step in any tier, and costs what it did. A Dynamic Mesh's point is faster than before.**

## The review's points

1. **The Cable's point**. The walk keeps its point in one `KeptVector`, written in place. Two more things had to change for that to be free, both found by measuring:
   - `transformPointInto` takes the point as an object. As three numbers it allocated 176 bytes a walk even in V8's top tier, since V8 allocates each number passed to a call it does not inline.
   - The Dynamic Mesh's point is a `KeptVector` too. With points of two shapes the shared function slowed both callers.
2. **`multiplyQuatTuplesRaw`** makes its tuple and no other object again.
3. **Tests against the former bodies**, below. The generators make zeros of either sign and rotation components beyond 1, outputs are tested as either input and as both, and the test for an all-zero rotation is back.
4. **One product function:** `multiplyQuatsRaw` in core replaces the runtime's `multiplyQuaternion` and the physics' `multiplyQuat`, in the navmesh bake too. No package imports anything new but core.

| | Commit |
| --- | --- |
| 1. The walk's one object, and the allocation measure moved to the test kit | "Walk a Cable's point in one kept object …" |
| 2. The tuple product | "Multiply quaternion tuples …" |
| 3. One product function | "Multiply rotations in the physics …" |
| 4. The bit-for-bit tests | "Hold each caller …" |
| 5. The Dynamic Mesh's point class | "Give a Dynamic Mesh's point …" |

## Allocation of a Cable's walk

Bytes a walk of three actors and one component, plain Node 22:

| Form | Top tier | Below it |
| --- | --- | --- |
| Main | 0 | 4,496 |
| As reviewed | 0 | 4,752 |
| Now | 0 | 4,544 |

Below the top tier V8 allocates every number it works out, on main as well. What the reviewed form added were four objects of 64 bytes; those are gone, and 48 bytes remain for the point's last write.

`cable-world-point.test.ts` holds both tiers: under 4 bytes compiled, and below the top tier within 100 bytes of the former walk, which stands in the test. On `0c7e1d8536` it fails with 192 bytes, in a plain run and in a coverage run. `allocatedBytesPerCall` is now `@haptic/test-kit/allocated-bytes`, which every package's tests can reach.

## Timing

Nanoseconds, median of three runs, both callers in one process and called as the engine calls them:

| | Main | As reviewed | Now |
| --- | --- | --- | --- |
| A Cable's walk, 4 steps | 96 | 92 | 98 |
| A Dynamic Mesh's point | 48 | 51 | 28 |
| A Cable's walk, below the top tier | 3,812 | 3,740 | 3,730 |
| A Dynamic Mesh's point, below the top tier | 896 | 840 | 830 |

The same form's runs lie up to 7 ns apart, so the three walks cost the same here. Below the top tier this does not show the twofold cost the review measured on a copy of the function: there the walk itself outweighs it. Safari's engine was not measured.

The other paths, lowest and median of 14 runs, main against this branch before its last commit, which does not touch them. All eight cases ran in one process, so the numbers are not those of the first report.

| Path | Main | Now |
| --- | --- | --- |
| Compose a pose, uniform | 108, 114 | 111, 115 |
| Compose a pose, sheared | 720, 732 | 722, 734 |
| Relative pose | 46, 77 | 48, 71 |
| `rotateVector` | 11.9, 12.0 | 11.9, 12.0 |
| `rotateQuatVec` | 11.2, 11.4 | 11.9, 12.1 |
| Product of two rotations | 13.5, 14.0 | 11.5, 11.6 |

## New tests

| Test | Time |
| --- | --- |
| A Cable's walk allocates nothing once compiled, and no object a step before that | 153 ms |
| A Cable's world point, through actors, components and a spring arm | 33 ms |
| Composition and relative pose, uniform parent | 42 ms |
| Composition and relative pose, sheared parent | 73 ms |
| `rotateVector` | 7 ms |
| `transformPointInto`, in place too | 13 ms |
| The physics' `rotateQuatVec` | 10 ms |
| Core's functions against every former copy | 65 ms |
| All zeros taken as they are | 1 ms |

Each compares with `Object.is` against a transcription of the former body. Put back to see them fail: a unit rotation in the poses (3 tests fail), the raw rotation in the colliders (1), the products swapped (2), the position added last (2), an object a step (1).

## Checks

- Unit tests: 2,837 passed, 31 skipped, in 211 files.
- Browser: `p7-physics`, `ragdoll`, `movement-slopes`, `water`, `water-depth`, `water-coverage` and `simulation-play`: 19 passed, 1 skipped (an opt-in test). In Chromium 159, older than the version the repository pins. No browser spec draws a Cable.
- Type checks of `core`, `physics`, `runtime`, `render`, `test-kit` and the editor pass. ESLint: no errors. Tooling tests: 283 passed. Hygiene: no violations.

The script host's `transformPoint` still keeps its own two lines: it adds the position last, which rounds differently, and was not timed.

The work was done directly, without sub-agents.
