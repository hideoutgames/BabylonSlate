# Packaging lists graph compile errors: report

Branch `agent/packaging-graph-errors-s7b1`, cut from `main` at `dc5cba80`. No pull request, issue or merge was made.

## Commits

| Commit | What it does |
| --- | --- |
| `d8e53064` | The export lists each compile error as a warning (`export-compile-errors.ts`, called by `exportProjectGameArtifact`), a `diagnosticsOnly` option on Play's compile check, unit tests, browser spec, docs and reference. |
| `8a0a5857` | A line whose message has no full stop gets one. More tests: order among the warnings, an error at no node, an error that does not stop Play. |
| `5f97f73f` | Docs only: the scripting pages and the Preview Build page no longer say that every compile error is let through. |

## How it works

- Play's list comes from `collectPlayPreviewScripts` with `checkAnimGraphs`, filtered by `isBlockingError`. The export calls that function and that filter, over the saved documents of the assets the game includes, without generating code a second time.
- It covers Classes and function libraries, Scene and Scene Layer scripts and Animation Graphs. A Code error still stops the export.
- The check runs after the export has succeeded, so everything that stopped packaging still stops it first, with the same message.
- `ref.missing_pin` is not listed, as Play's dialog does not list it.
- Play, its dialog and the compilers are unchanged.

## Exact texts

Each error is one line, in the order Play finds them, before all other warnings. There is no cap or grouping: Play's dialog also has one row per error.

- At a node: `Class "Main" has a compile error at "Branch": "Delta Seconds" of Event Tick is a Float, which does not connect to "Condition" (Bool) on Branch.`
- At no node: `Class "Twins" has a compile error: <message>`
- The first word is the asset type label: `Class`, `Scene`, `3D Animation Graph` and so on.
- Output Log: `Packaging warning: <line>` and `Preview Build warning: <line>`, the prefixes already in use.

A Preview Build has no window for warnings; the Output Log is its only place. The lines are written just before the game launches, with no new prompt.

## Tests

New unit cases in `export-game-artifact.test.ts`, "graph compile errors":

| Case | Failed first | Local time |
| --- | --- | --- |
| A package lists the Class, Scene script and Animation Graph errors, first | Yes, on the old export | 33 to 400 ms (the first case also loads modules) |
| The same for a Preview Build | Yes, on the old export | 18 to 29 ms |
| Nothing for a Class the game leaves out, nor without errors | Yes, on the old export (its included Class was not listed) | 24 to 30 ms |
| An error at no node, ending as a sentence | Yes, on `d8e53064` (missing full stop) | 9 to 17 ms |
| An error that does not stop Play is left out | No: it passes on the old code. It fails when the filter is changed to severity alone | 10 to 21 ms |

Putting the lines after the other warnings makes the first two cases fail.

New browser test in `e2e/preview-build-preparation.spec.ts`: Play stops with Play Anyway, a Preview Build starts and logs the line, and a package is saved with the line under Packaging Warnings and in the Output Log. About 21 s. With the old export it failed at the Preview Build log line, so its packaging half was not seen failing separately. No existing spec covered Packaging Warnings.

**Differs from the brief:** the named case in `export-game.test.ts` got only a comment, not the warning lines. It calls `collectAndExportGame`, which has no project registry and so cannot run Play's check. The Class and Animation Graph expectations are in the new cases above, one level up, where packaging and Preview Build enter.

## Checks

| Check | Result | Commit |
| --- | --- | --- |
| 24 unit files: export, Play content and sources, graph check parity, document and Play contexts, graph panel, Packaging window, Preview Build overlay, Output Log, both always-run files, two docs files | 914 passed | `d8e53064` |
| 13 unit files: the export ones again, both always-run files, docs, location labels | 489 passed | `5f97f73f` |
| The other 13 unit files of the first row again: parity, Play sources, contexts, graph panel, Packaging window, Preview Build overlay, Output Log | 434 passed | `5f97f73f` |
| Feature Test gate, whole file | 56 passed | `5f97f73f` |
| Editor type check (app, test, node, e2e); eslint on changed files; `pnpm lint:promises` | Passed | `8a0a5857` |
| Six `node --test` policy files | 22 passed | `5f97f73f` plus this report |
| `check-public-hygiene.mjs` | No violations | `5f97f73f` plus this report |
| Browser: preview-build-preparation, p14-export, p14-preview-build, packaged-scalability, render-settings-export, auto-build-number, app-icon-preview, save-game-parity, material-compile-fallback | 21 passed | `8a0a5857` |
| Browser: basic-3d-mannequin-shadow-hosts, mirror, p11-ai, p16-audio, pixel-art-editor, play-touch-trace, qa-core-runtime, scene-layer-class-sync-triggers, touch-shell | 37 passed | `5f97f73f` |

Code is identical between `8a0a5857` and `5f97f73f`.

The browser runs used the machine's Chromium revision 1243, not the 1260 that the pinned Playwright expects.

## Findings

- **Behaviour before the change:** the new unit cases gave a successful export with no warnings for the Class and the Animation Graph. In the browser, Play stopped and the Preview Build started without a line. This was seen through the tests, not by hand.
- **The faulty wire in the game:** the generated code is `if (ctx.deltaSeconds)`, so the number is used as a condition: not zero is true. Play Anyway generates the same condition; only debugging probes, loop guards and ids differ. This was compared in generated code for the Class wire, not by running a packaged game.
- **Cost:** about 0.5 s for the Feature Test project (518 included assets), one local measurement.
- **Feature Test starter rule:** does not apply. No component, asset type, node, setting or Play feature is added or changed.
- **Skills:** writing-tests. No React or engine code was touched, so the UI and Babylon skills were not used.

## Not tested

- `large-project-route` and `play-sustained-route`, which need opt-in settings, and `startup-context-loss` and `worker-single-start`, which only use the exporter package.
- Packages other than web, a real device, WebKit, and a project with many errors in the Packaging window (its list scrolls).
- The docs site build.
- A Scene Layer script and a function library with an error; they take the same path as the tested kinds.

## Open questions

1. **Plugins that the export preset switches differently from the editor.** Play's check reads the assets mounted in the editor. By reading the code, not by a test: an asset of a plugin that only the preset enables is not checked, so its errors are not listed, and a graph that uses such a plugin's Class could be listed with an error the game does not have. Options: accept it, or let the check take the export's own asset list, a larger change to `play-content-service.ts`. Not built.
2. **A deleted Save Game field in an Animation Graph.** The existing stop looks at Class, Scene and Scene Layer scripts only. In an Animation Graph the same error did not stop an export before and should now be a warning. Should it stop the export too? Not changed, and not tested.
