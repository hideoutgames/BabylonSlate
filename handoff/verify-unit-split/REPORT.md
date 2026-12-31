# Verify unit split: report

Branch `agent/verify-unit-split-r7n3`, cut from `main` at `700e0a72b3`. One real commit, `634b11dac8`: "Verify runs the unit work as three jobs at once under a unit check that passes only when all three did." This report is the commit after it and is not for merging.

No pull request was opened and nothing was merged. **The work is unmerged**: it is done only when the orchestrator's pull request passes Verify and lands on `main`.

Skills used: `writing-tests` (the new and changed contract tests, with a mutation check) and `wait-efficiently` (the tooling suite ran through `agent:wait local`). Rules read: `AGENTS.md`, the workflow, asking, public repository, no AI artwork, text separators and documentation rules, and `.agents/reference/testing.md`.

## The shape

The old `unit` job ran three stages in turn. Each is now a part of the unit work with a job of its own, and all three start at once:

| Job | Runs | Time limit |
| --- | --- | --- |
| `unit-packages` | `pnpm test:coverage --part=packages`: every package's tests in one instrumented Vitest run, with the per-package coverage gates | 35 min |
| `unit-editor-logic` | `pnpm test:coverage --part=editor-logic` (the editor's logic tests in Node), then the compile-hold gate with `HAPTIC_GATE_INSTANCING=1` | 15 min |
| `unit-editor-dom` | `pnpm test:coverage --part=editor-dom` (the editor's DOM tests, listed and then run in one Vitest run on the hosted runner) | 25 min |
| `unit` | The gate: needs the three parts, then `node scripts/verify-unit-gate.mjs` | 5 min |

Why this shape:

- **The package run is not split.** A package's gate counts what the other packages' tests reach in it. Measured here: the tests of `packages/input` alone give that package 58.03% of branches, under its 60% gate. So the instrumented run stays one Vitest run with the same arguments and environment as before; only the stages after it moved out.
- **The editor stages are two jobs, not one.** Together they take 18.9 minutes on a typical runner and about 23 on the slowest one seen, so one job for both would already pass 20 minutes. Apart they take 7.8 and 11.8 minutes.
- **The instancing step rides with the shortest part.** It takes 12 seconds and belongs to no part of `pnpm test:coverage`, as before.
- **The gate keeps the name `unit`.** Branch protection requires that name. Its `if` is `always() && (github.event_name != 'pull_request' || github.event.pull_request.draft == false)`: GitHub skips a job whose needs did not all succeed and counts a skipped required check as passed, so the gate runs whatever the parts ended as. On a draft the parts and the gate skip by the same condition, as every job does today.
- **The gate decides in a tested script.** It passes the job's `needs` context as JSON to `scripts/verify-unit-gate.mjs`, which fails unless the needs are exactly the three part jobs and each result is `success`. A failed, cancelled, skipped or missing part fails it, and so does a need that is no unit part. It prints one line per part and names the parts that did not succeed.
- **The gate has the same first two steps as every job** (checkout of the head with full history, then the merge of the current base), as the brief asks for every new job and as `verification-policy.test.mjs` requires of every job. It installs nothing: the script runs on the runner's own Node, as the merge script does.

Jobs for one ready pull request: 11 instead of 8 (three more), at most 10 at once because the gate starts when the parts have ended. Runner time goes up by about two minutes per run (two more set-ups and the gate). The permissions, the concurrency group, the pinned actions and the standard runners are unchanged.

## Expected times

Stage times from the unit job's log of the Verify run on `main` at `700e0a72b3`, plus the job's own set-up (41 seconds there: checkout 14, pnpm 4, Node 10, install 12, job start 1). The range is the same stage over the seven unit jobs of the last six Verify runs on `main`, two of which ran on slow runners (one of them the same commit as a run that took a fifth less).

| Part | Stage time at `700e0a72b3` | Expected job time | Range of the job over those seven |
| --- | --- | --- | --- |
| `unit-packages` | 1,065 s | 18.4 min | 15.7 to 23.3 min |
| `unit-editor-logic` | 413 s, plus 12 s for the instancing step | 7.8 min | 6.4 to 9.3 min |
| `unit-editor-dom` | 668 s, plus under 1 s to list the files | 11.8 min | 9.9 to 12.2 min on finished runs; at least 14 on the slowest runner, where the old limit cut the stage after 13.5 min |
| `unit` (gate) | checkout and one script | about half a minute | not measured |

- The unit work's wall-clock time goes from 36.7 minutes (the old job at `700e0a72b3`; over 45 on the slowest runner) to about 19 minutes: the package part plus the gate.
- On a typical runner no part passes 20 minutes. **The package part does on a slow runner**: the stage took 21.5 and 22.6 minutes in two of the seven jobs. Its limit of 35 minutes leaves a third free even then; see the sharding option below.
- Time used of each limit on the slowest runner seen: 67% for the packages, 62% for the editor logic and about 60% for the editor DOM (an estimate, since that stage never finished there). The old job was at 100% there.
- The e2e shards are now the longest jobs of a run (29 to 42 minutes at `700e0a72b3`).

## Checks a pull request will show

On a ready pull request, eleven checks from Verify:

`static`, `unit-packages`, `unit-editor-logic`, `unit-editor-dom`, `unit`, `e2e (1)`, `e2e (2)`, `e2e (3)`, `e2e (4)`, `e2e (5)`, `e2e (6)`.

- No job has a `name:`, so each check is named by its job id, and the matrix job by `e2e (N)`. A contract test now derives these names from the workflow and requires `requiredVerifyJobs` to equal them.
- `unit` appears as "expected" until the three parts have ended, then runs for about half a minute.
- On a draft pull request the run shows six skipped rows: `static`, the three parts, `unit` and the unexpanded `e2e`.
- Branch protection needs no change: it requires `static`, `unit` and `e2e (1)` to `e2e (5)`. The three parts are not required by name; `unit` answers for them.

## What each changed file now says

Scripts:

- `scripts/verification-policy.mjs`: the policy gains `unitParts: ["packages", "editor-logic", "editor-dom"]`. `unitPartJobs` are the job names (`unit-<part>`), and `requiredVerifyJobs` lists `static`, the three part jobs, `unit` and the six shards.
- `scripts/test-runner.mjs`: the `coverage` mode is the whole unit work, part by part in the policy's order, exactly the stages it ran before. `--part=<name>` runs one part alone. Anything else (an unknown part, two parts, a part with a filter, a bare filter) is refused before a stage starts. `editor` (`pnpm test:editor-unit`) and `verify` are unchanged, and `pnpm verify` still runs the whole unit work through `coverage`.
- `scripts/run-tests.mjs` is unchanged: it already passes the arguments through. `package.json` is unchanged: `pnpm test:coverage` keeps its name and meaning.
- `scripts/verify-unit-gate.mjs` (new): the gate's decision, described above.
- `scripts/agent-wait.mjs`: `ci` requires each part's own job through the policy, so a passed `unit` never stands for a part that is missing, unfinished or failed. Both failure messages now name the jobs, for example "Verify did not complete successfully: unit-editor-dom: failure, unit: failure." The conditions for success are the same as before.
- `scripts/verify-local.mjs`: the report's `requiredCi` is the policy's job list instead of a hand-written one.
- `scripts/test-selection.mjs`: a change to the policy selects the contracts of its readers (runner, gate, wait helper, distribution preflight) in `pnpm verify:local`.

Tests:

- `scripts/test-runner.test.mjs`: each part, started as its job starts it against a stub Vitest, runs exactly its stages (literal argument lists, with coverage on for the packages only), the three together equal what `pnpm test:coverage` runs, and five wrong argument lists start nothing.
- `scripts/verification-policy.test.mjs`: one job per part with its command and the draft condition and no needs; no other job runs a part or the whole; exactly one job runs the instancing gate; the gate needs exactly the parts, has `always()` with the draft condition, ends with the script step fed by `toJSON(needs)`, has no `continue-on-error` and no install; `requiredVerifyJobs` equals the checks the workflow produces.
- `scripts/verify-unit-gate.test.mjs` (new): the script as a process: all succeeded passes; each part as `failure`, `cancelled`, `skipped` or an unknown result fails and is named; a missing part, a need with no result, a need that is no unit part, an empty or malformed context and an unset one all fail.
- `scripts/agent-wait.test.mjs`: the fixture run has the eleven jobs. New cases, each with a run that reports success and a passed `unit`: a failed part, a cancelled part, a part still running, a missing part and a missing `unit` cannot produce success. Two more check the named jobs in the message.
- `scripts/preflight-selection.test.mjs` and `scripts/distribution/preflight.test.mjs`: the new selection, and the fixture's job list.

Workflows and pages:

- `.github/workflows/verify.yml`: the four jobs, the job count comment (11 per pull request, 10 at once, 44 for four ready pull requests) and comments on the parts, the instancing step and the gate.
- `.github/workflows/webkit-smoke.yml`: its comment's job count (it said seven, which was already out of date).
- `.agents/reference/testing.md`: the wait helper's `ci` paragraph, the Vitest projects paragraph (the three parts and `--part`), the Verify job shape (parts, limits, gate, what the gate guards against, and what sharding the package run would need), the required job names against branch protection, the concurrency budget (11 jobs) and the skipped-check rows of a draft.
- `.agents/rules/agent-workflow.md`: the merge gate sentence names the three parts and `unit`.
- `.agents/skills/wait-efficiently/SKILL.md`: "all eleven jobs" (it said seven), and that a failure names the jobs.
- `.agents/reference/distribution.md`: the list of jobs distribution requires.

`git grep` finds no other mention of `test:coverage`, the unit job or the shard counts that needed a change. `vitest.workspace.ts` still describes the command correctly.

## Sharding the package part (described, not built)

The package part will pass 20 minutes soon: it is at 18.4 on a typical runner, has reached 23.3 on a slow one, and the next batch adds tests. By the per-file times in the log, its 1,599 files hold about 700 s of test time in `packages/render`, 600 s in the Node project and 260 s in the package DOM tests, so two shards by file would take roughly 10 minutes each (an estimate).

How it would work: the shards run `vitest run --coverage --shard=<i>/<n> --reporter=blob`, upload their blob files as artifacts, and one later job downloads them and runs `vitest run --merge-reports=<directory> --coverage`, which is the only place the gates apply. That job would be a need of `unit` in place of the package part.

Verified here, on Vitest 5.1.2 with the v8 provider, through `pnpm test` on the seven test files of `packages/input` (104 tests):

- Two shards with the blob reporter, merged with `--merge-reports` and `--coverage`, give the same coverage summary as one unsharded run: 1,903 file entries, each identical, and the same totals.
- The merge applies the gates: its threshold messages are the unsharded run's, line for line (90 lines), and it exits with a failure for them.
- **A shard's own run applies the gates too**, to its share of the coverage: both shards failed with lower numbers (36.32% of branches for `packages/input` against 58.03% merged). No CLI option was found that switches the configuration's per-package gates off (not checked exhaustively), so `vitest.workspace.ts` would have to leave them out for a shard run, for example by an environment variable the runner sets.
- **Each blob file was about 70 MB** even for seven test files, because it holds the coverage of every included source file.

Not verified:

- The size of the blobs and the time of the merge for the whole suite. The merge took 14 seconds for seven files, most of it fixed cost.
- Whether artifact storage of 140 MB or more per run is within the account's allowance. `.agents/reference/testing.md` asks to establish that before adding uploads.
- How evenly Vitest's shards fall across the three projects, and anything on a hosted runner.

Why it is not built: it needs a change to the coverage configuration, artifact uploads and downloads between jobs, a merge job that becomes the only gate, and two more jobs (thirteen per pull request, past the limit of three added jobs). None of it can be proven without a run. It is not small and not plainly sound.

## Decisions for the owner

1. **Shard the package part?** Options: (a) leave it at one job with the 35 minute limit (built); (b) shard it as described above, in a change of its own, after settling artifact storage. Recommendation: (a) now, and (b) when the part's typical time passes about 22 minutes or a slow runner comes near 30. The step that would say so is the `packages` stage time in the job's log.
2. **Gate with or without a checkout.** Built: the gate checks out and merges like every job and runs a tested script (about half a minute). The alternative is a gate with one inline shell step and no checkout (about ten seconds), which needs `verification-policy.test.mjs` to exempt the gate from "every job starts with the checkout and the merge" and leaves the decision untested. Recommendation: keep what is built. Consider the inline gate only if item 7 of the list below shows that the gate of a superseded run delays the next run.
3. **Three parts or two.** Built: three, which uses all three added jobs the brief allows. Two parts (one job for both editor stages) would save one set-up of about 40 seconds and one job, at 18.9 minutes typical and about 23 on a slow runner. Recommendation: keep three.

## What a run must show

None of this could be run here. To tick off on the first pull request's Verify run:

- [ ] A draft pull request's run shows six skipped rows and starts no runner: `static`, `unit-packages`, `unit-editor-logic`, `unit-editor-dom`, `unit`, `e2e`.
- [ ] The ready run shows exactly the eleven checks listed above.
- [ ] The three parts start together with `static` and the shards, and each passes.
- [ ] The job times are near the expected ones: about 18 minutes for the packages, 8 for the editor logic, 12 for the editor DOM.
- [ ] `unit-packages` prints the coverage table and applies the gates as before (the same single Vitest run; the part argument never reaches Vitest).
- [ ] `unit` starts only after the third part has ended, passes within about a minute, and its script step prints three lines ending in "success".
- [ ] A superseded run (a push while Verify runs): the cancelled run's `unit` job still starts, fails within a minute on the old commit, and does not hold back the new run by more than that. This is the cost of `always()`.
- [ ] GitHub accepts the new `unit` job as the required check: the merge box shows it as required and waits for it.
- [ ] `pnpm agent:wait ci --pr <number>` from this branch returns success on the green run.
- [ ] The first Verify run on `main` after the merge has the same shape.

What a green run cannot show: that a failed or cancelled part makes `unit` fail instead of skip. That rests on the `if` condition (pinned by the workflow contract), the script (its own test) and GitHub's documented behaviour of `always()`. The first run in which a part fails will show it: `unit` must be red, not skipped.

Two things to expect after the merge:

- **Runs started before the merge keep the old shape.** A wait helper from a checkout that has this change reports them as failed, naming the three missing part jobs. Wait for such a run from a checkout without the change, or push to the pull request to start a new run. A re-run of an old run keeps its old workflow.
- **Distribution preflight requires the three part jobs**, so only commits verified after the merge qualify.

## Checks run

All on `634b11dac8` unless noted. No full stage, no coverage run, no browser test, no workspace-wide type check and no `pnpm verify` was run.

| Check | Scope | Result |
| --- | --- | --- |
| `pnpm test:tooling` through `agent:wait local` | Every tooling contract, among them the runner, the policy, the gate, the wait helper, the selection, the runner policy for workflows, the code names on the reference pages and the dot separators | 315 of 315 pass |
| `pnpm test:agent-wait` | The wait helper's test alone | 38 of 38 pass |
| `node scripts/run-tests.mjs tooling scripts/distribution/preflight.test.mjs` | Distribution preflight with the new job list | 6 of 6 pass |
| `pnpm lint` on the twelve changed scripts | Scoped lint | Pass |
| `node scripts/check-public-hygiene.mjs` with the commit range and messages | Tracked files, added lines, the commit message | No violations |
| `git diff --check` | Whitespace of the change | Clean |
| actionlint 1.7.7 on `verify.yml`, shell and Python checks off | Workflow syntax, expressions, contexts and `needs` | No findings; in changed copies it reported a wrong `needs` name and an undefined context property |
| Six mutations, each reverted | The gate passing a skipped part; the gate job without `always()`; the gate needing two parts; the wait helper ignoring missing jobs; a part running another part's stage; the instancing step removed | Each fails at least one test |
| Vitest `list` only, no test run | The files each part selects | 1,599 for the packages with no editor file, 449 editor logic, 338 editor DOM: the counts the run at `700e0a72b3` executed |
| Shard and merge experiment through `pnpm test` | The seven test files of `packages/input` | As described under sharding; the runs end in failure by design, since a selection cannot meet the gates |
