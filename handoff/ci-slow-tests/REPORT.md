# Unit tests near the time limit on CI

**Rule B is built** on `agent/ci-unit-timeout-s15i`, a clean branch cut from `main` (`5ab9b56261`), as one commit: `95aa3531df`. `agent/ci-slow-tests-s15f` holds only the list and is not for merging.

- A unit test has 15 s when `CI` is set and 5 s otherwise, in all three projects (node, jsdom, babylon). `CI=false` counts as not set.
- A limit that a test sets itself stands, and the browser specs are untouched.
- A tooling test pins both values, and that every project uses them. It failed first.
- I checked it with a test of 6 s in each project, not kept: it fails at 5 s without `CI` and passes with it, and a test with a limit of its own of 2 s fails at 2 s in both.
- `testing.md` has the rule, the measured spread, and that a test expected to take more than about 3 s on a fast machine sets its own limit.

Checks at `95aa3531df`: tooling 316 passed; 5 unit test files over the three projects, 114 passed; ESLint and hygiene clean. Only a Verify run shows it on the real runners.

What follows is the proposal as it was.

List and measurement only: nothing in the repository's tests, configuration or workflows is changed. The list was made with `list.mjs` beside this file, which reads the job logs and finds each test's limit in the source of that commit.

**My proposal: a longer default limit for the unit jobs on CI only, 15 s instead of 5 s.** A limit per test cannot be aimed, because the same test on the same code took 1.0 s in one run and 5.0 s in the next.

## What the last green Verify run shows

Run `53074318454` on `main` (`73e67195f3`): 63 tests took more than 3,000 ms. **Every one of them has a limit of its own**, from 15 s to 240 s. So the list you asked for is empty for that run. The script could not read the limit of two of them, and I looked those up: both have 60 s.

The two runs after it that I read each failed on a test that was not near the limit there:

| Run | Failed on |
| --- | --- |
| `main`, `f78f036949` | The read-only Timeline sweep, 5,048 ms |
| The batch's pull request, `30aa31fd4a` | The same sweep, 5,018 ms; a foliage brush test passed at 4,963 ms. The read-only Sprite test failed too, but not on time: my helper did not wait for a menu that opened late. `main` has the fix (`bb555f9741`) |

## The runner decides

The Timeline test, its helper, the Timeline panel and the shared controls did not change at all between the last green run and the failed one. The sweep took **1,046 ms, then 5,048 ms**.

Every test that both runs printed, failed run against green run:

| Job | Tests | Half of them took at least | 1 in 20 took at least | The worst |
| --- | --- | --- | --- | --- |
| `unit-editor-dom` | 599 | 1.7 times as long | 2.5 times | 4.8 times |
| `unit-packages` | 523 | 0.6 times | 1.0 times | 1.9 times |
| `unit-editor-logic` | 121 | 0.9 times | 1.1 times | 1.1 times |

So within one run one job got a slow machine and another a fast one. Whole jobs vary as much: in the last four runs on `main`, `unit-editor-dom` ran for 460 s to 809 s and `unit-packages` for 691 s to 1,185 s.

## Tests without a limit above 3,000 ms

None in the last green run. These are from the slower runs:

| Time | Run | Test |
| --- | --- | --- |
| 5,048 and 5,018 ms | Both | `timeline-panel.test.tsx`: takes no edit of a read-only clip, whose keys can still be selected |
| 4,963 ms | Pull request | `scene-brush-input.test.ts`: starts the next stroke at once over one that is still planting |
| 4,340 ms | Pull request | `scene-brush-input.test.ts`: the same, beside one that is still planting |
| 3,459 ms | Pull request | `scene-brush-input.test.ts`: keeps both an edit made elsewhere while a wide stroke is still planting and the stroke |
| 3,200 and 3,370 ms | Both | `actor-prefab-panel.test.tsx`: takes no edit of a read-only Class's components |
| 3,237 ms | `main` | `my-class-panel.multi.test.tsx`: takes no edit of a read-only Class's members |
| 3,228 ms | Pull request | `scene-brush-input.test.ts`: plants the rest of a very wide click, on a device three times slower |
| 3,228 ms | Pull request | `scene-brush-input.test.ts`: ends a dab where Minimum Spacing leaves no more room |
| 3,019 ms | Pull request | `sprite-editor.test.tsx`: takes no edit of a read-only Sprite |

Nine tests. **`main` has given eight of them limits of their own since** (`28938e09e1`, `ee9974b1d6`). The very wide click (3,228 ms) still has none. The next slow machine would show others.

## The two rules

**A. A limit of its own for each.**

- Covers the nine above, eight of them already. To be safe against the spread measured here, it would have to cover every test that takes about 1 s on a fast machine. In the last green run those are 87 without a limit: 69 in `unit-packages`, 16 in `unit-editor-dom`, 2 in `unit-editor-logic`.
- A test that hangs fails as fast as today everywhere else.
- Each new test needs the right guess, and a wrong one shows only on a slow machine, in someone else's merge.

**B. A default of 15 s for the unit jobs on CI (recommended).** One line: `testTimeout` in the Vitest configuration, 15 s when `CI` is set and 5 s otherwise. Limits that tests set themselves stay as they are.

- Covers every test that takes up to about 3 s on a fast machine, at the worst spread measured.
- **Cost:** a test that hangs takes 15 s to fail instead of 5 s. That is 10 s more for each, and only in a run that fails anyway. Twenty hanging tests in one file would add about 200 s; the jobs stop at 25 minutes (`unit-editor-dom`) and 35 minutes (`unit-packages`). A green run costs nothing.
- On a developer's machine nothing changes, so a test that becomes slow is still noticed there.
- It hides a test that slowly grows from 5 s to 15 s on CI. The log still prints the time of every test above 300 ms, and `list.mjs` lists them in a minute.

With B, tests that can take more than 15 s keep needing their own limit, as the 63 have today. The limits `main` has now can stay.

I did not look at hooks (`beforeEach` and the like), which have a limit of 10 s of their own, and none of the runs failed on one.
