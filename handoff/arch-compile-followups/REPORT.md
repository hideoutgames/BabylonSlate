# Follow-ups to the compile inputs

Branch `agent/arch-compile-followups-s8a6`, cut from the batch branch at `1755defc`. Both items are built, one commit each. The code's head is `dd83e819`.

**For the owner to know**
- Play now calls an interface function that was renamed since by its current name from an Animation Object, as an exported game does.
- I expect a user of an Editor Utility to see no difference (item 2).

## Items

### 1. Play's Call Interface in an Animation Object (`fce0e124`)

- **Changed:** `graphCompileInputs` gives the Script Interfaces to `animations` too, so Play, Compile on Save and the export pass the same ones. The export's own line for them is gone.
- **Cache key:** an Animation Graph's key holds a fingerprint of the functions of the interfaces its document names. Renaming a function there compiles the graph again; a change to any other interface does not.
- **Left as it was:** the export still gives Animation Graphs the catalog of Animation Graph variables and Play does not. By reading, it can only matter for a Get or Set Anim Graph Variable node inside an Animation Object. I found no project where the code differs, and did not test that node there.
- **Reference:** the paragraph in `scripting.md` that described the difference.

| Test | Time | Failed first |
| --- | --- | --- |
| Third case of `graph-compile-parity.test.ts`, now "equal": Play's whole script equals the export's | 0.20 s | Yes |
| `script-compiler.anim-data.test.ts`: compiled again for a rename, not for another interface | 0.01 s | Yes |
| `graph-compile-inputs.test.ts`: `animations` holds the interfaces | 0.01 s | Expectation changed with the code, not run before it |

### 2. The editor's utilities use the shared inputs (`dd83e819`)

- **Changed:** `collectEditorUtilityScripts` takes its options from `graphCompileInputs`.
- **Test:** `play-content-service.test.ts` compiles one Function Library for Play and for an Editor Utility and expects the same script (0.01 s). It failed first.

**What differed in the generated code**, for a library saved before its assets changed:

| Node | Utility before | Utility now, and Play |
| --- | --- | --- |
| Call Global Event, after the event gained a field | Passed only the old fields | Passes the new one with its default |
| Get Save Field, after the field became a Float | Read it as an Integer | Reads it as a Float |
| Set Anim Graph Variable, after the variable became an Enum | Would keep the stored member id (by reading) | Passes the member's name |

- **Diagnostics:** this function returns none, before or after.
- **What a user would see:** nothing I could find. The editor gives a utility no Save Game and no Scene, and offers it no Global Event nodes, so these three only run there through a library, where they have no receiver. The Feature Test project's utility scripts were the same byte for byte before and after.
- **A Save Game that cannot be read** does not stop a utility: the shared function then goes on without it.

## Option 3, not built: sharing Code's own options

**Correction to the earlier report.** It said Play refuses a call of a function a library lacks. That finding (`code.library_function`) is a warning, so sharing it would not stop an export.

By reading, one thing could stop an export that succeeds today:
- Play's catalog names every Code class of the project. The export's names only the ones the game includes.
- If a Code asset the game leaves out declares the same class name as one it includes, `extends` of that name is "ambiguous", which is an error, and an export fails on a Code error.

**How to list it as a warning instead:**
- Keep the export's catalog as it is, for the code it generates.
- The packaging warnings already come from Play's own check (`exportCompileErrors`), which uses Play's catalog and includes Code. So the ambiguous name should be listed there already; I did not run such a project.
- The missing library function is not listed, because that list leaves warnings out. To show it, let the list take `code.library_function` as well. That is a small change in `export-compile-errors.ts`.

## Checks

All on `dd83e819`.

| Check | Result |
| --- | --- |
| Unit tests: 54 files, every one that uses the changed files, with the ones the brief names and the three always-run files | 1,397 passed |
| Type checks: the editor's four programs, `packages/exporter` | Pass |
| eslint on changed files, and `pnpm lint:promises` | 0 problems |
| Policy tests (33) and the public hygiene check | Pass |
| Browser: p14-export, p14-preview-build, preview-build-preparation, save-game-parity, p5-scripting, anim-graph-preview, animation-events, qa-animation-overlap | 26 passed |
| Browser: a throwaway spec that runs an Editor Utility | 1 passed |

- **The Editor Utility spec:** no spec in the repository runs one. Mine opened a trusted project whose utility calls a library with a Call Global Event, and found its line in the Output Log. Its first run looked for that line without opening the Output Log and failed; the corrected one passed. It is not on the branch.

## Not confirmed

- No browser spec calls a renamed interface function from an Animation Object. The unit test compares the generated code.
- The browser was an older Chromium than the pinned Playwright asks for. WebKit, an iPad and the full CI were not run.

Skills used: writing-tests, wait-efficiently.
