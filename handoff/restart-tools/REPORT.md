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
