# Publishing decisions

Branch `agent/publishing-decisions-s14b`, cut from `6ea34c0b7e`, with `main` (`f78f036949`) merged in at `162fcea59f`. Head: `78b6dc657c`.

**Both answers of the owner and the five follow-ups are in, with tests that failed first.** Nothing is open.

| Commit | What it does |
| --- | --- |
| `9167788e7b` | Packaging asks about unsaved changes: **Save & Package** or **Cancel** |
| `674f9dfc2b` | A Preview Build that loses its graphics while the Startup Scene loads starts again once |

## When the restarted page does not start

`71e19256ac` on `agent/publishing-followups-s15e` (its head now). The error ends the restarting state. A held console line is answered with "The game did not start again:" and the error, a held trace shows the same in the Profiler, and Stats goes back to off. The console then takes the next line. The test failed first.

Checks at `71e19256ac`: the 5 test files of the change, 72 passed; the lost graphics spec, 8 passed; types and hygiene clean.

## Second follow-ups

Branch `agent/publishing-followups-s15e`, cut from `78b6dc657c`. Head: `2cb33fc5c5`. Each commit but the last has a test that failed first.

| Commit | Point | What it does |
| --- | --- | --- |
| `33b8a4603f` | N1 | What is typed or pressed while the restarted page loads is held, then given to it |
| `aa33a3b763` | N2 | The console and the Profiler say that a cut recording is lost |
| `93d245bdac` | N3 | Packaging with unsaved changes works while Play is stopped at a breakpoint |
| `2cb33fc5c5` | Spec | The Stop test waits with the usual limit |

- **N1.** Console lines, a Stats press and a trace wait without a time limit of their own. The ten seconds count from when the page gets them. A Stop drops them.
- **N2.** It only tells: "The game started again, so the recording was lost. Record again once it runs." What was recorded is in the page that is gone, so keeping it would mean sending it over during the recording. A cut frame capture or trace is named too.
- **N3.** Packaging now asks the same question Save All does: whether files can be written. So a Simulation still refuses with its reason, and so does anything else that holds the files, now with its reason too.
- **Spec.** The usual limit is 5 s, and the old fault left the preview for 4 s in that case, so this spec alone would no longer catch it. The unit test does: it expects the preview to be gone at once.

Checks at `2cb33fc5c5`: unit tests 175 files, 2,909 passed; tooling 315 passed; browser specs 4 files, 11 passed (lost graphics, the packaging question, Play's console, Profiler); types and hygiene clean.

## Follow-ups

| Commit | Point | What it does |
| --- | --- | --- |
| `df9e7d3818`, `572a391eb9` | S4, S5 | The window says why nothing can be saved, and so nothing packaged |
| `1357d35139` | S2 | Stop ends the preview at once while the game restarts |
| `caba20786b` | S1 | The console and the Profiler follow the restarted page |
| `78b6dc657c` | S3 | Stats shows off after the restart |

**S4.** The reason is the Preview Build's own sentence, from the same function: "Read-only during Simulation Play. Press it again once the documents can be edited." It comes before the question, as there. It is shown in the window's **Packaging Failed** note, not in the Preview Build's dialog: that dialog is titled "Preview Build Failed", and the window already has a place for its failures, right where **Package** was pressed. A project without unsaved changes can still be packaged during a Simulation. I also closed a silent case: another operation that holds the files, such as removing unused files.

**S5.** "The project's folder cannot be found, so your changes were not saved and nothing was packaged."

**S1 to S3 share one message.** The page that goes says that it restarts. The editor then ends its tools' session with that page, answers open console lines ("The game started again before it answered."), and turns Stats off. It opens the next session once the new page runs; an open console takes that page's input. Recording in between is refused with "The game is starting again. Record once it runs." A Stop in between waits for no answer.

The browser spec now uses the console after a restart. It also stops a preview whose new page never listens, which fails without the editor's part. The Profiler and the input are covered by component tests with a stand-in page.

## Packaging asks first

It is the same dialog as a Preview Build's, `PlayUnsavedDialog`, with the sentence "Packaging uses the saved project. Save your changes before packaging?" and the list of what is unsaved. Escape and **Cancel** close the question alone; the window stays open. The note in the window is gone.

- **Every way goes through it.** The menu entry and the shortcut only open the window, and its one **Package** button starts every platform. The test runs Web, Windows and Linux; macOS, Android and iOS use the same button.
- **When saving does not finish, nothing is packaged.** Save Failed names the files and says that Packaging did not start. A save that stops with an error, such as a full disk, shows its reason in the window.
- **Changed Project Settings count as unsaved too**, as for a Preview Build. Packaging used to take them as they were without a word.

**Look at:** with **Auto Increment Build Number** on, each package changes the Build Number, and that is an unsaved change. So the next package asks again. The page says so. If that is a nuisance, the new number could be saved right after the package.

**Who still meets "not saved yet".** The export keeps its check. In the editor only two callers exist, the Packaging window and a Preview Build, and both save first. What is left is code that calls the export itself, which today is only tests.

## A Preview Build restarts once

The player's page now makes the same restart object for a Preview Build as for an exported game; before, it made none. There is one path and one rule: once, and only while the Startup Scene loads. The restarted page asks the editor for the game again and reports a warning.

- The **Preview Session Report** says: "The graphics were lost while the Startup Scene loaded, so the game started again."
- A second loss shows the error screen as before, and its details say that the game had restarted.
- Play in the editor is unchanged, and the page says so.
- The desktop app lets the frame load the restarted address; a test holds that. I did not run the desktop app.

**Noticed, not changed:** the report lists every entry without an asset under **Unknown Asset**, this warning too, and the group starts closed. A name such as **Game** would fit better.

## Checks

All at `78b6dc657c`.

| Check | Result |
| --- | --- |
| Unit tests of the changed files and every test that imports one, with the three that always run | 73 files, 1,451 passed, 1 skipped |
| Docs page tests, with the documentation index and its examples | 13 files, 130 passed |
| Tooling | 315 passed |
| Browser specs: the new question, lost graphics (exported game and Preview Build), Build Number, packaged Scalability, Preview Build, export, Save Game, Play's console, Profiler | 10 files, 25 passed |
| Types: exporter, player, desktop, and the editor's programs | Clean |
| ESLint on the changed files, public hygiene (tree, range and messages), docs build | Clean |

- **Browser version:** the project pins Chromium 1260; this machine has 1243.
- Two older specs package with something unsaved. Their shared helper answers the question for them, and they now wait for the window's message before the download.
- **Skills used:** writing-tests, wait-efficiently, editor-ui-components, shadcn.
- Not run: the unfiltered unit suite, coverage and `pnpm verify`, as asked.
