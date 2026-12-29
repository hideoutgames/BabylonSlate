# Handoff: editor duplicates and search, and review fixes on keyboard wiring

Snapshot: 2026-12-29T13:57Z. Base: `main` at `aa60f46d`.

Two pieces of work. The **editor duplicates** task is unfinished and is the successor's to do. The **keyboard wiring** branch is finished and waits for review; a successor touches it only for review fixes. Neither is merged, and neither has a pull request.

| Work | Branch | Head of real work | State |
| --- | --- | --- | --- |
| Editor duplicates | `agent/arch-editor-duplicates-s8a5` | `b23dd894` | Item 1 written, with four failing tests and no cases of its own. Items 2 to 9 not written |
| Keyboard wiring | `agent/graph-keyboard-connect-s7b2` | `7b3ec907` | Done and checked. Its later commit is a handoff-only one |

# Part 1: editor duplicates

## Standing rules

- Targeted checks only: never the unfiltered unit suite, all browser tests, `pnpm verify` or a workspace-wide type check.
- One commit per item. Commit messages are complete sentences without attribution lines, even where the host adds them by default.
- No pull request and no issue. The coordinator reads the branch from git and merges.
- The repository is public: no names, emails, device or account details, session ids, model names, absolute paths or raw command output in a commit or report.
- CI is about fifteen times slower: keep a new test under about 1.5 s locally or give it an explicit limit, and report its local time.
- Do not touch the game host (`apps/player`, the editor's `play-session*.ts`), the compile inputs (`play-content-service.ts`, `export-game.ts`), the viewport panels or the render package: other work holds them. Item 7 has one copy in the render package; see there.
- For each duplicate, read both copies and state whether they are equal or where they differ. If they differ, write a test that shows the difference on `main`, then keep the one named below, or ask in the report when neither is plainly right. Nothing a user can see may change, except item 1, which is decided.
- Before touching components, read the editor UI skills, the component catalog rules and `.agents/rules/display-names.md`.

Background: `handoff/architecture-review/REPORT.md` on `agent/architecture-review-s7b7` (read it with `git show`; it is never merged). The owner decided that every finding is to be fixed.

## The nine items

### 1. Search fields (finding 5): started, `b23dd894`

**Brief.** Every search field matches typed words in any order, through `searchWords` and `holdsSearchWords` in `packages/core/src/search-words.ts`. Move the fields that still look for the whole typed text: `useCatalogFilter` in `packages/editor-kit/src/catalog-dialog.tsx`, `checklist-dialog.tsx`, `tag-picker.tsx`, `behaviour-tree-editor.tsx`, `listed-projects.ts`, `timeline-rows.ts`, `play-inspect-tree.ts`, `trace-snapshot.ts`, `actor-prefab-panel.tsx`, `scene-details-panel.tsx`, `clone-project-dialog.tsx`, and every other field found by searching for filters over typed text (list them all in the report, moved or not, with the reason for any left). The Settings search keeps its hyphen rule on top of the helper, and the node palette keeps its ranking. Each changed field gets one case that types two words in the other order and finds the row; it must fail on `main`. Correct any page under `docs/` that describes how a search matches. The keyboard wiring branch changes `CatalogMenu`: keep free of conflicts with it, or say exactly where they meet.

**Done.** The source of all fields in the table below. The type checks of the editor, `editor-kit` and `assets` pass on `b23dd894`. A trial merge with the keyboard wiring branch has no conflict; both change `catalog-menu.tsx`, in different places.

**Left.**

1. Four tests fail on `b23dd894` (28 files run: 840 passed, 4 failed). Decide each; do not just change the expectation:
   - `search-index.test.ts`, "get variable" should find only "Get health" and now also finds "Get targetActor". The new last tier joins a row's label, description and keywords and looks for each word anywhere in them, so a word is found inside another word.
   - `search-index.test.ts`, "set heat" should find only the function and now finds a second row, for the same reason: "set" is found inside "assets/", and "heat" inside "Heatable". Both faults go away if the last tier looks for the words in the label only, or only at the start of a word.
   - `tilemap-editor.test.tsx`, "tile 12" should list 12, 120, 121 and now lists 112 too, since 12 is found inside 112. Matching the start of the number keeps today's result.
   - `scene-details-panel.test.tsx`, the query "bloom bloom" is meant as words that only two rows together hold. It now means "bloom". A query such as "vignette bloom" keeps the test's meaning.
2. One case per changed field, seen to fail on `main`. None is written. Existing fixtures that suit them are named in the table.
3. Documentation. `docs/editor/search.md` line 13 describes Global Search ("Type part of a name…"); `docs/graphics/post-processing.md` line 34 describes Filter Properties. `docs/editor/content-browser.md`, `docs/scenes/actors.md`, `docs/scripting/classes.md` and `docs/scripting/index.md` already say any order.
4. The catalog row of `CatalogMenu` in `.agents/reference/components.md`, if it is to name the default filter.

**A side effect to report.** In the Scene Inspector, a section is shown when its joined text holds the query, and shows all its rows when no single row does. Two words from different rows of a section now show that whole section. Before, that happened only when they stood next to each other.

**All search fields found**

| Field | Where the match is | State | Where a case fits |
| --- | --- | --- | --- |
| Catalog dialogs | `useCatalogFilter`, `catalog-dialog.tsx` | Moved. It had no caller; the Behaviour Tree one now uses it | `catalog-dialog.test.tsx` |
| Behaviour Tree: Add Decorator, Add Service | `behaviour-tree-editor.tsx` | Moved, through `useCatalogFilter` | `behaviour-tree-editor.test.tsx`, "adds a decorator from the attachment catalog" |
| Default filter of `CatalogMenu` | `catalog-menu.tsx` | Moved. Its callers pass their own filter today | `catalog-menu.test.tsx` |
| Checklist dialogs | `checklist-dialog.tsx` | Moved | `checklist-dialog.test.tsx` |
| Tag picker | `tag-picker.tsx` | Moved | `tag-picker.test.tsx` |
| Global Search | `packages/assets/src/search-index.ts` | Moved, as a last tier; two tests fail | `search-index.test.ts` |
| Homepage projects | `listed-projects.ts` | Moved | `listed-projects.test.ts` |
| Homepage templates | `homepage-template-browser.tsx` | Moved | `homepage.test.tsx`, "searches custom templates" |
| Homepage account settings | `homepage-account-center.tsx` | Moved | `subscription-billing.test.tsx` renders it |
| Clone Project repositories | `clone-project-dialog.tsx` | Moved | `clone-project-dialog.test.tsx` |
| Settings | `settings-modal.tsx` | Moved to the helper; the hyphen rule and the whole-word rule for keywords stay | Already any order: `settings-modal.test.tsx` |
| Folder pickers | `filterFolderTreeRows`, `content-browser-tree.ts` | Moved | `content-browser-helpers.test.ts` |
| Assets panel | `scene-assets.ts` | Already any order; follows the new signature of `folderPathMatches` | Existing tests |
| Timeline tracks | `timeline-rows.ts` | Moved | `timeline-rows.test.ts` |
| Tilemap palette: tiles, autotiles | `tilemap-editor.tsx` | Moved; one test fails | `tilemap-editor.test.tsx` |
| Scene Inspector: Filter Properties, Search Components | `scene-details-panel.tsx` | Moved; one test fails | `scene-details-panel.test.tsx` |
| Prefab components | `actor-prefab-panel.tsx` | Moved | `actor-prefab-panel.test.tsx`, "lists search matches flat" |
| Data Tree: tree and entries | `data-asset-panels.tsx` | Moved; entries match over path and values together | `data-asset-panels.test.tsx` |
| Save Game fields | `save-game-panels.tsx` | Moved | `save-game-panels.test.tsx` |
| Source Control Items window | `diff-actors-panel.tsx` | Moved | `diff-panels.test.tsx`, its search step |
| Simulation Outliner and Inspector | `simulation-outliner.tsx`, `simulation-inspector.tsx` | Moved | `simulation-inspector.test.tsx`; the Outliner has no test yet |
| Play's object inspector | `play-inspect-tree.ts` | Moved | `play-inspect-tree.test.ts` |
| Trace: snapshot, changes, log | `trace-snapshot.ts`, `trace-snapshot-view.tsx`, `trace-view.ts` | Moved | `trace-snapshot.test.ts`, `trace-editor.test.tsx`, `trace-view.test.ts` |
| Profiler: scripts, frame stages | `performance-scripts.tsx`, `frame-report-view.tsx` | Moved | `diagnostic-results-dialog.test.tsx` has both fixtures |
| `SearchDialog`, `SearchDropdown` and every picker on them | `search-dialog.tsx` | Already any order | None needed |
| Content Browser grid and class tree, Outliner | `content-browser-model.ts`, `content-browser-filter-sort.ts`, `content-browser-helpers.ts`, `outliner-structure.tsx` | Already any order | None needed |
| Place Actors, Add Component | `uiSearchRank`, `ui-palette.ts` | Already any order, with ranking | None needed |
| Add Node | `node-palette-search.ts` | Left: keeps its ranking, by the brief; already any order | None needed |
| Console completion | `packages/debugger/src/autocomplete.ts` | Left: completes one token as it is typed, not a search field | None |
| Name Contains of an asset query | `packages/core/src/asset-queries.ts` | Left: a script's exact input, not typed search | None |
| Rich text tag completion | `markup-autocomplete.ts` | Left: completion | None |

### 2. Readers of extension manifests (finding 20, first part): not started

**Brief.** `record`, `text`, `optionalText` and `list` are equal in `extension-classes.ts`, `extension-fields.ts`, `extension-graph-types.ts` and `extension-pin-types.ts` (`packages/assets/src/`): one `manifest-readers.ts` that the four use. Do not start the wider replacement of record readers across the repository: that comes last, after the other packages have merged.

**Found.** `record`, `text` and `optionalText` are equal character for character in all four. `list` stands in `extension-classes.ts` and `extension-graph-types.ts` only, and is equal.

### 3. `isNode`, `patternNames`, `isReference`: not started

**Brief.** They are equal in `code-api-compile.ts` and `code-class-values.ts` (`apps/editor/src/lib/`): one home.

**Found.** Equal but for their comments. `code-api-compile.ts` already exports `isNode` and `patternNames`; `isReference` is private in both. Check for an import cycle before `code-class-values.ts` imports from it; a small module of its own avoids the question.

### 4. `splitTopLevel`: not started, but the question is answered by reading

**Brief.** The one in `code-types.ts` counts the `>` of `=>` as a closing bracket, the one in `code-source.ts` does not. Find out whether a user can see the difference (a Code member whose type holds an arrow function is the case to try). If it is a visible fault, fix it with a test that fails first, and keep one function. If it is not visible, keep one function and say why the other form was harmless.

**Found.** They differ, and by reading a user cannot see it. No graph type is a function, so an annotation with `=>` in it ends as a Wildcard however it is split: `(() => void) | null`, `Map<string, () => void>`, `Map<() => void, Actor>` and `Array<() => void>` all do. The one input that differs is `Class<() => Actor, X>`, which is not valid TypeScript. Confirm these with a small table test of `codeAnnotationValueType`; none was run. The versions also differ in form: `code-types.ts` takes a separator, trims and keeps empty parts; `code-source.ts` splits at commas, does not trim, drops empty parts and skips strings and comments. Keep the one in `code-source.ts`, with a separator, and let the callers trim.

### 5. Picker rows hook: not started

**Brief.** Equal in `tilemap-editor.tsx` and `tileset-editor.tsx`: one hook.

**Found.** Equal bodies under two names: `useRegistryPickerAssets` in `tilemap-editor.tsx` and `useAssetOptions` in `tileset-editor.tsx`. Several other editors build the same rows inline, filtered; they are outside this item.

### 6. `listedParent`: not started

**Brief.** Equal in `outliner-structure.tsx` and `prefab-preview.ts`: one function. `prefab-preview.ts` is otherwise left alone.

**Found.** Equal logic. The one in `prefab-preview.ts` is a closure over `parentById`; the other takes the map. Keep the second and export it, or give it a small module, since `outliner-structure.tsx` brings React with it.

### 7. `movableBuffer`: not started

**Brief.** Equal in `desktop-package-client.ts` and `convert-fbx-to-glb.ts`: one function.

**Found.** Equal but for line breaks. One is in `packages/exporter/src/`, the other in `packages/render/src/`, which other work holds. The shared home would be `core`. Editing the render file is a one-line import change; the brief names the file but also closes the package, so say in the report what was done.

### 8. The play, pause and speed clock: not started

**Brief.** Equal in `anim-graph-preview-session.ts` and `blend-space-preview-session.ts`: one clock both use.

**Found.** `advanceRealTime`, the 0.1 s limit, `subscribe`, `getSnapshot`, `setSpeed` and `changes` do the same. Two differences:
- `setPlaying` with the value it already has does nothing in the Animation Graph and publishes in the Blend Space. Both windows only ever call it with the opposite value, so nobody can see it.
- The Animation Graph also tells its hold listeners when playing changes, and its `tick` refuses negative time.

A shared base class for the snapshot, the listeners and the clock fits both; the Animation Graph adds its hold listeners on top.

### 9. Asset header in the build tool: examined, to be left

**Brief.** `vite-engine-plugins.ts` reads the asset file header by hand: read it through the codec in `packages/assets/src/hasset.ts`, if the build tool can import it without pulling the app in; if it cannot, say why and leave it.

**Found.** It cannot. A probe config importing `@haptic/assets/hasset` fails to load with both of Vite's config loaders: the config is run by Node, workspace packages stay outside the bundle, and `hasset.ts` imports its neighbours without a file extension, which Node does not resolve. The modules the plugin imports today have no such imports. The codec also imports the whole of `@haptic/core`. Report it as left, with this reason.

## Checks before the report, on the branch head

The unit tests of every file changed and of the tests that grep shows using them; the two always-run files (`apps/player/package-side-effects.test.ts`, `apps/editor/src/services/edit-gesture-boundaries.test.ts`); type checks of every package and app touched; eslint on changed files; the six policy tests and the hygiene check; and every browser spec that types into a search field that changed, plus the Tilemap, Tileset, Outliner and Animation preview specs for items 5, 6 and 8.

## The report

A handoff-only commit adding only `handoff/arch-editor-duplicates/REPORT.md`. Per item: the commit by sha, equal or different and how you know, what moved where, the tests with local times and whether each failed first, and anything left with its reason. For item 1, the full list of search fields. Then the checks with counts and the sha they ran on.

Done means: each item is a commit on the branch or is reported with a reason, item 1's cases failed on `main` and pass now, nothing else a user can see has changed, all checks pass on the head, and the branch and its report commit are pushed.

# Part 2: keyboard wiring

## The owner's decisions, final

- The design is approved as built ("Approve as built").
- "Add Node as an option for Connect To": built.
- Not to be built: highlighting the target pin on the canvas, Tab stopping at nodes only, State Machine and Behaviour Tree equivalents.
- Stay as built: Tab stops at the fields inside a node, Alt+K opens Connect to, both commands show in the mouse and touch menu, nodes that share a title are numbered.

## Commits, in order

| Commit | What it holds |
| --- | --- |
| `27a9d0a0` | The pure parts: reading order, pin list, compatible pins, names of links |
| `8a6a5e47` | `CatalogMenu` can show the steps of one command |
| `456dbd7c` | The two commands, their lists, Alt+K and the Tab order |
| `714addca` | Documentation, the browser test, commands only where nodes take the focus |
| `72c6f005` | Tab and Shift+Tab keep the focus when the next node is far outside the view |
| `39f9756a` | State Machine transitions stay Tab stops |
| `5efb7d6f` | A time limit for the slowest new test |
| `eef287b6` | Handoff only, not to be merged |
| `7b3ec907` | Add Node at the end of Connect to |
| `27bdfec2` | Handoff only, not to be merged |

## What was verified

On `7b3ec907`, the last real commit: 74 unit test files (1786 passed); every browser spec that touches a graph editor (139 passed, 9 skipped); type checks of `graph-ui`, `editor-kit` and the editor; eslint without errors; the six policy tests (22 passed); public hygiene. Earlier results are in `handoff/graph-keyboard/REPORT.md` on that branch.

Not tested: a real screen reader, Safari, an iPad keyboard, macOS, and how long the pin list takes in a very large graph.

## How it is laid out, in `packages/graph-ui/src/` unless noted

- `graph-keyboard-links.ts`: pure. `readingOrder`, `nodeNames`, `pinChoices`, `onlyFreePin`, `connectTargets`, `nodeLinks`, `nodeLinkGroups`, `filterByWords`. No React, no canvas.
- `graph-link-menu.tsx`: `GraphLinkMenu`, one component for all lists. A `GraphLinkMenuRequest` says which one: `connect` without a pin (step one), `connect` with a pin (step two), or `disconnect`. It turns the pure results into rows.
- `CatalogMenu` in `packages/editor-kit/src/catalog-menu.tsx` is the popup. `step` empties the search when it changes while the menu stays open; `keepOpen` on an item does not close it; `onBack` takes Escape; `highlightFirst` shows what Enter takes; `lastItem` is a row no filter removes, with `renderNotice` for the line above it.
- `graph-tab-order.ts`: `attachGraphTabOrder` moves the focus between nodes and leaves Tab inside a node, and past the first and last one, to the browser. React Flow keeps nodes in the order they were added, which is why this exists.
- `graph-editor.tsx` holds the wiring:
  - `openLinkMenu` opens a list; `connectFromLinkMenu` and `disconnectFromLinkMenu` act on a choice.
  - `connectPins` is the one function a released wire and the list both use.
  - `openAddNodeForPin` is the one function a dropped wire and the Add Node row both use. `pendingConnect.listed` marks the second case: it decides the placement beside the pin, the way back and the focus. `finishListedAdd` writes the message.
  - `tabTarget` is the node to focus once it is mounted. The canvas centres it when it is out of view, because React Flow counts a node it has just mounted as visible.
  - `keyboardLinks` says where the commands exist: not read-only, not `connectDraggedToNode`, and only with `nodesFocusable`.

## Which test pins what

| Test | Pins |
| --- | --- |
| `graph-keyboard-links.test.ts` | The pure functions |
| `graph-tab-order.test.tsx` | Tab in, between and out of nodes; a node that is not mounted |
| `graph-link-menu.test.tsx` | The lists, the steps, one change per choice, the message, where the commands are not offered, Add Node. One case compares the list with tapping every pin |
| `graph-editor.test.tsx` | Add Node from the list gives what a dropped wire gives; which wires are Tab stops |
| `catalog-menu.test.tsx` | The steps of `CatalogMenu` |
| `e2e/graph-keyboard-links.spec.ts` | Wiring, unwiring, far nodes and Add Node with the keyboard alone, with focus and undo |

## For review fixes

Add commits after the head of the branch and do not rewrite it. Update `docs/scripting/index.md` ("Connect pins with the keyboard") and the graph rows of `.agents/reference/components.md` with the behaviour. If the lists change, take the pictures again. Two known limits, both reported: the Add Node row is at the end of the list, not pinned to the bottom of the popup; and it never adds a conversion node, as a dropped wire does not.

# Part 3: about the environment

- **Browser.** The container's Chromium is older than the revision the repository's Playwright asks for, so `pnpm test:e2e` finds no browser. What worked, with no download: a scratch folder holding links named `chromium-<wanted>` and `chromium_headless_shell-<wanted>` to the installed ones, and `PLAYWRIGHT_BROWSERS_PATH` set to that folder. Export it in every command; it does not carry over between them.
- **Browser specs.** `pnpm --silent agent:wait local --script test:e2e -- <specs>` in the background. It builds first, about a minute and a half. Every spec that touches a graph editor (54 files, 148 tests) takes about 35 minutes; six files about 11.
- **Do not edit the checkout while it builds.** The runner refuses the build ("Source changed during the build"). For other work meanwhile, use a second worktree; `pnpm install` there takes seconds.
- **Quick browser loop.** Start the editor's dev server and point a small Playwright config in `.cache/` at it with two or three workers: 15 to 40 seconds a run. The server stops noticing file changes after a while and goes on serving the old code, which once made a test pass that should have failed. Restart it after every change.
- **Pictures.** `handoff/graph-keyboard/capture.spec.ts` and its config, on the keyboard wiring branch, are a working example: about a minute for fourteen pictures.
- **Unit tests.** `pnpm --silent agent:wait local --script test -- <files>` runs one job at a time; the 74 files take about 6 minutes. Starting several test processes side by side outside this runner was declined once, so keep to the runner.
- **Type checks.** The editor's takes about two minutes, the packages' a few seconds each.
- **jsdom draws no wires** without a measured layout: use `stubMeasuredGraphLayout` in `graph-editor.test.tsx`.
- **Finding documents in the browser specs.** `createContentBrowserAsset` creates an asset without opening it; follow it with `openAssetFromBrowser`. Every open tab stays mounted, so a plain locator may find a hidden graph.
- No test failed for reasons of the machine.

# Next steps

1. Read `AGENTS.md`, the rules and skills it names, and this file. Fetch, check out `agent/arch-editor-duplicates-s8a5`, and confirm `b23dd894` is there.
2. Settle the four failing tests of item 1, then add the case for each moved field and see each fail on `main`. Correct the two documentation pages.
3. Items 2, 3, 5, 6, 7 and 8, one commit each. They are small, and what differs is written above.
4. Item 4: run the table test first, then keep one function. Item 9: report it as left.
5. Run the checks, write the report, push, stop.

In flight: nothing. No process, subscription or scheduled task is left running, and no uncommitted change exists.
