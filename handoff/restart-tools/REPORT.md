# Restart Tools

Branch `agent/restart-tools-s14e`, cut from `main` (`f78f036949`). Head: `381cd19c26`. No report is in its history.

**The blocking point and the four others are in, each with a test that failed first.** Nothing is open.

| Commit | Point | What it does |
| --- | --- | --- |
| `e3c06a9aa3` | B1 | A `.ts` written outside the editor brings the button |
| `a6fc40fd6f` | S4 | A Script Interface that comes, moves or gets another name counts |
| `414cd2330c` | S2 | Tools are compared by id, not by order |
| `8960f413c5` | S3 | The tooltip says that the tools lose what they keep in memory |
| `4f4a98fe31` | S1 | The new code is compiled and loaded before any tool is shut down |
| `381cd19c26` | Reference | A sentence about the old restart is gone |

**B1.** Confirmed. The snapshot copies the time of every Code asset. One test writes the `.ts` through the storage and lets `ProjectService` rescan, as the editor does. A second one changes the time in the entry in place and expects the button.

**S1, what a press does now:**

- The new code is compiled and loaded into a host of its own first. Only then are the old tools shut down.
- A tool that does not compile, or whose project parent does not, runs on untouched in the old host: its memory, its waiting Delays and its old libraries stay. The Output Log says so and gives the compiler's reason.
- If nothing compiles, or the new code cannot be loaded, nothing is shut down. In the second case the button shows that it failed, and the log says why.
- After a press the button goes, even if one tool was left running. It comes back with the next change of its files.
- A Function Library that does not compile goes along in its old version, for the tools that call it.

**Look at:** while one tool is left running, it and the restarted tools are in two hosts. A Global Event called in one is not heard in the other, until the next full restart. Keeping them together would mean swapping code under a running tool.

**S4.** Any Script Interface counts, not only those a tool names, because a name that is missing today cannot be known. That costs one compile of the tools when one is created, renamed or moved.

**S2.** The test compiles the same two tools in the other order and expects no button.

## Check results by head

| Head | Unit tests | Tooling | Browser specs | Types, ESLint, hygiene |
| --- | --- | --- | --- | --- |
| `0f773bd685` | 24 files, 708 passed | 315 passed | 2 files, 4 passed | Clean |
| `6c059d15cf` | 11 files, 454 passed | 315 passed | 2 files, 4 passed | Clean |

None failed. The browser specs are plugins and Code asset. The first row covers every file changed since `381cd19c26`, the second those changed since `0f773bd685`.

## A library with errors

`6c059d15cf` on `agent/restart-tools-followups-2-s15p`, cut from `0f773bd685`. There were two causes, and the test fails with either one left:

- Only tools that failed were remembered, not a library. So the next look did not check for errors, and took the faulty library for new code.
- The restarted tools' list held the faulty library beside the old version they kept, so they differed from everything.

Now no button comes after an edit that leaves nothing different, nor when the library is put back as the tools run it. It comes when the library is repaired to something else.

## Review of the follow-ups

Two commits on `agent/restart-tools-followups-s15k`. Head: `0f773bd685`. Each has a test that failed first.

| Commit | Point | What it does |
| --- | --- | --- |
| `704b7ab648` | B1 | Only an error that would stop Play stops a tool, by the same function (`isBlockingError`) |
| `0f773bd685` | B2 | The button compares each tool with what it runs now; one that is not running counts as different |

- **B1.** The test's graph has a wire to a missing pin and an execution loop, which is a warning. It fails when every error counts, and when warnings count. This is also the first of the two tests the reviewer missed: what does not count as a failure is what restarts. The page names the rule: "an error that would stop Play".
- **B2.** While a listed tool waits for its repair, a change of its files also runs the check of Compiler Results, as only that shows a repair that leaves the code as it was. With no tool waiting, looking costs what it did.
- **A tool kept running:** the button comes when the code that failed compiles as it is. It does not come when the edit is undone, as the tool runs that code already.
- **The second missed test:** a tool whose parent has errors runs on, and the Output Log names the parent's errors. It passed from the start; it fails when I take the parents out of the rule.
- **New, look at:** if new code compiles but fails to load, the tools run on as before, and the button comes back after the next change of their files, even one that leaves the new code the same. Before, it stayed away until the code changed again.

Checks at `0f773bd685`: unit tests 24 files, 708 passed; tooling 315 passed; browser specs 2 files, 4 passed (plugins, Code asset); types, ESLint, hygiene and docs build clean. I did not press the button by hand in the editor.

## Follow-ups

Branch `agent/restart-tools-followups-s15k`, cut from `381cd19c26`. Head then: `7afba989d8`. F1 to F3 each have a test that failed first.

| Commit | Point | What it does |
| --- | --- | --- |
| `5af71bb426` | F1 | A graph tool with errors in its Compiler Results counts as one that does not compile |
| `d5919eb812` | F2 | One restart at a time |
| `8969865b83` | F3 | The hint stands under the label; the component catalog describes it |
| `6540bbd115` | B1's test | Also covers a closed Code parent and a Code library |
| `7afba989d8` | Page | Says in one place which listed classes do not start |

- **F1.** The graphs go through the same check that fills **Compiler Results**. It runs when tools start, not each time an edit is looked at, so an edit costs what it did.
- **Look at:** the check also runs when the project opens, as it does for Code. So a listed graph tool with errors, which started until now, no longer starts, and the Output Log gives its errors. The Feature Test's own tool passes the check; a test holds that.
- **F2.** A second press does nothing and says so to its caller. The test calls the restart twice at once, as **More Actions** can.
- **F3.** The Play button's tooltip already has a form with two lines; the hint uses it now. The catalog describes `hint` and that form.
- **B1's test** passes for all three, so there was no further fault.

Checks at `7afba989d8`: unit tests 21 files, 637 passed; tooling 315 passed; browser specs 4 files, 16 passed, 1 skipped (toolbar overflow, Simulation, plugins, Code asset); types, ESLint, hygiene and docs build clean.

## Checks

All at `4f4a98fe31`; the one commit after it changes a sentence in the reference.

| Check | Result |
| --- | --- |
| Unit tests of the changed files and every test that imports one, with the three that always run | 171 files, 3,040 passed |
| Tooling | 315 passed |
| Browser specs: toolbar overflow, Simulation, plugins, Code asset | 4 files, 16 passed, 1 skipped |
| Types: the player and the editor's programs | Clean |
| ESLint on the changed files, public hygiene (range and messages), docs build | Clean |

- The milliseconds in the assets decisions report were measured before this round. Since then each comparison also copies the times of the project's Code assets; I did not measure again.
- **Browser version:** the project pins Chromium 1260; this machine has 1243.
- **Skills used:** writing-tests, wait-efficiently, editor-ui-components.
- Not run: the unfiltered unit suite, coverage and `pnpm verify`, as asked. I did not press Restart Tools by hand in this round.
