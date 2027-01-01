# Publishing decisions

Branch `agent/publishing-decisions-s14b`, cut from `6ea34c0b7e`, with `main` (`f78f036949`) merged in at its end. The merge brought only two size budgets.

**Both answers of the owner are in, each in one commit with tests that failed first.** Nothing is open.

| Commit | What it does |
| --- | --- |
| `9167788e7b` | Packaging asks about unsaved changes: **Save & Package** or **Cancel** |
| `674f9dfc2b` | A Preview Build that loses its graphics while the Startup Scene loads starts again once |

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

The unit, type and docs checks ran at `674f9dfc2b`, before the merge; the browser specs ran after it.

| Check | Result |
| --- | --- |
| Unit tests of the changed files and every test that imports one, with the three that always run | 66 files, 1,404 passed, 1 skipped |
| Docs page tests, with the documentation index and its examples | 13 files, 130 passed |
| Tooling | 315 passed |
| Browser specs: the new question, lost graphics (exported game and Preview Build), Build Number, packaged Scalability, Preview Build, export, Save Game | 8 files, 22 passed |
| Types: exporter, player, desktop, and the editor's programs | Clean |
| ESLint on the changed files, public hygiene (tree, range and messages), docs build | Clean |

- **Browser version:** the project pins Chromium 1260; this machine has 1243.
- Two older specs package with something unsaved. Their shared helper answers the question for them, and they now wait for the window's message before the download.
- **Skills used:** writing-tests, wait-efficiently, editor-ui-components, shadcn.
- Not run: the unfiltered unit suite, coverage and `pnpm verify`, as asked.
