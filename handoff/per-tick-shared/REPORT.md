# One set of transform functions for what runs every tick

Branch `agent/per-tick-shared-s9e5`, cut from `ebeba7f663`. The code is `7d8f6ad6fa`; `3c55b80361` after it changes tests and two comments only. This replaces the earlier reports.

**Every path gives the numbers it gave before, to the last bit. A Cable's walk allocates what main's does in V8's lower tiers, 48 bytes less in Maglev and nothing in the top tier, on Node 22 and on Node 26 with Maglev.**

Node 26.15.1 ran in this container, from its package in the npm registry, so both were measured here.

## The third review's points

1. **The finiteness check is held now.** Where Maglev ran, which the former walk's reading shows, the walk must allocate at least 40 bytes less than the former one. With `Number.isFinite` back that case fails on Node 26 (0 where 48 is saved).
   - The review asked for a reading near zero there. In this container the walk reads 1,152 against the former walk's 1,200, at every run, alone or after the other cases, so that bound would fail here. The 48 bytes between them are the same in the review's measurement (0.1 against 48.1), so the test asks for the difference. Why the two setups differ was not found.
   - On Node 22, which CI runs, Maglev does not exist, so nothing there can show this saving.
2. **Each coordinate alone.** Values that are not finite now go into the root actor too, on each axis in turn. Its position is added last, so one coordinate alone is not finite, and the test checks that all three cases came up. Leaving any one coordinate out of the check fails it.
3. **Comments** corrected, and one says why the flags are set back to V8's defaults: V8 cannot be asked for a flag's value.

## The second review's points

1. **The walk and Maglev.** The red test reproduced: 144 bytes on Node 26. `Number.isFinite` is a third of that. The rest are the numbers written to the kept object's fields, three a step, which Maglev allocates too.
   - The shared function is now `transformPointInPlace(transform, point)` on a tuple, as the Cable's own function was before it was shared. V8 keeps an array's numbers in place in every tier. The Dynamic Mesh uses a tuple as well, and the kept object is gone.
   - The end of the walk compares each number with the ends of the finite range, held in two constants. Subtracting a number from itself saved as much in Maglev but cost 96 bytes below it. The answer for infinities and NaN is as before, and tested.
2. **With a component.** The test walks a component and three actors.
   - **Under a spring arm** the walk still allocates in `springArmSocketOffset`: a list of three numbers, the object it hands to core with its `properties`, and the settings core reads from them. That is 152 to 296 bytes a walk in the top tier, about 750 in Maglev and 1,780 below. While the arm's Camera Probe is on it is only the list. Main does the same. It was left: the function has three callers and the settings come from core's parser, so it is not as small a change as the point's.
3. **`multiplyQuatTuplesRaw`** reads by index: 80 bytes a call on both Nodes, its result, where taking the arrays apart made it 208.

## Allocation of a Cable's walk

Bytes a walk of a component and three actors. "Lower" is with Maglev and TurboFan off, "Maglev" with TurboFan off, "top" with Maglev off.

| Form | Lower, both Nodes | Maglev, Node 26 | Top, both Nodes |
| --- | --- | --- | --- |
| Main | 4,496 | 1,200 | 0 |
| First review (`0c7e1d8536`) | 4,752 | not measured alone | 0 |
| Second review (`e0dadcc84f`) | 4,544 | 1,392 | 0 |
| Now | 4,496 | 1,152 | 0 |

What is left in the lower tiers and in Maglev are the numbers the walk works out or reads, on main as well.

`cable-world-point.test.ts` has one case for each tier, bounded for what it is: no more than the former walk in the lower tiers, at least 40 bytes less in Maglev, and under 4 bytes in the top one. Each case loads the modules anew, since V8 keeps what it has compiled for another. In a build without Maglev the second case measures the lower tiers again. No case is skipped by version. The previous form fails two cases on either Node (48, and 48 or 192 bytes).

## Timing

Nanoseconds, median of three runs, both callers in one process and called as the engine calls them:

| | Main | Second review | Now |
| --- | --- | --- | --- |
| Cable's walk, top tier, Node 22 | 91 | 98 | 93 |
| Cable's walk, top tier, Node 26 | 82 | 91 | 80 |
| Cable's walk, Maglev, Node 26 | 737 | 727 | 759 |
| Cable's walk, lower tiers, Node 22 | 3,805 | 3,713 | 3,499 |
| Dynamic Mesh's point, top tier, Node 22 | 54 | 42 | 34 |
| Dynamic Mesh's point, top tier, Node 26 | 57 | 40 | 34 |
| Dynamic Mesh's point, Maglev, Node 26 | 222 | 201 | 209 |
| Dynamic Mesh's point, lower tiers, Node 22 | 942 | 873 | 859 |

In Maglev the runs of one form lie up to 40 ns apart, so the three walks cost the same there. Safari's engine was not measured.

The other paths did not change since the first report, where each cost what it does on main and the product of two rotations less.

## The commits

The six shared paths and the two points came first, then the first review's five commits (the bit-for-bit tests against the former bodies, one product function in core, the allocation measure in the test kit among them). Two commits answer the second review: the quaternion tuples, and the walk with its tests, which holds points 1 and 2 since they share one test. One answers the third.

## New tests

| Test | Time |
| --- | --- |
| A Cable's walk, lower tiers | 202 ms |
| A Cable's walk, Maglev or below | 197 ms |
| A Cable's walk, top tier | 33 ms |
| A Cable's world point to the last bit, points that are not finite among them | 40 ms |
| `transformPointInPlace` to the last bit | 11 ms |
| Core's functions against every former copy | 65 ms |
| Composition and relative pose, uniform and sheared parent | 42 and 73 ms |
| `rotateVector`, the physics' `rotateQuatVec` | 7 and 10 ms |

The last two rows are from the run before; those tests did not change.

## Checks

- After the third review: the Cable's and the poses' tests with the three always-run files on Node 22, the Cable's test on Node 26 and under coverage, the runtime's type check, ESLint and the 283 tooling tests pass. The runs below came before it; no code changed since.
- Unit tests on Node 22: 2,774 passed, 31 skipped, in 206 files. The eight test files nearest the change also on Node 26: 50 passed.
- Browser: `p7-physics`, `ragdoll`, `movement-slopes`, `water`, `water-depth`, `water-coverage` and `simulation-play`: 19 passed, 1 skipped (an opt-in test). In Chromium 159, older than the version the repository pins. No browser spec draws a Cable.
- Type checks of `core`, `runtime` and the editor pass. ESLint: no errors. Tooling tests: 283 passed. Hygiene: no violations.

The work was done directly, without sub-agents.
