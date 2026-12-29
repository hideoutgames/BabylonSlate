# Report: editor duplicates and search

Branch `agent/arch-editor-duplicates-s8a5`, base `main` at `aa60f46d`. Head of real work: `122ffcef`. The handoff commit `d822ddd8` and the commit of this report are not to be merged. No pull request, no issue. **Nothing here is merged.**

Skills used: writing-tests, editor-ui-components, shadcn, babylonjs, wait-efficiently.

| Item | Commit | Result |
| --- | --- | --- |
| 1. Search fields | `b23dd894`, `862445da` | Done |
| 2. Manifest readers | `88eca77a` | Done |
| 3. `isNode`, `patternNames`, `isReference` | `2f246a61` | Done |
| 4. `splitTopLevel` | `122ffcef` | Done. It was a visible fault, unlike the handoff's reading |
| 5. Picker rows hook | `d19da5bc` | Done |
| 6. `listedParent` | `d152d2b3` | Done |
| 7. `movableBuffer` | `32d46696` | Done |
| 8. Preview clock | `234999e9` | Done |
| 9. Asset header in the build tool | none | Left, with the reason below |

## To know before merging

- **Item 4 changes what a user can see**, in a rare case: `Class<() => Actor> | null` was a Wildcard in graphs and is now a class reference. Details under item 4.
- **A run that the rules forbid was started by mistake.** `pnpm test -- <files>` passes the `--` on, which drops the file list, so the unfiltered unit suite ran for about twelve minutes until it was stopped. No result of it is used here. `pnpm --silent agent:wait local --script test -- <files>` keeps the list, and every result below comes from that form.

## Item 1: search fields

Every field finds a row when each typed word stands somewhere in the row's own text, in any order.

**The four failing tests**, settled as ruled:

- Global Search: the last tier looks for the words in the label only. "get variable" and "set heat" pass with their old expectations, and the earlier tiers are as they were.
- Tilemap palette, "tile 12": the test now expects 12, 112, 120, 121, in the order of the sheet, and a comment says why 112 is listed.
- Scene Inspector: "bloom bloom" is now "vignette bloom".

**Documentation:** `docs/editor/search.md` says that the words of a name match in any order and rank last. `docs/graphics/post-processing.md` says the same of Filter Properties, and states the accepted side effect: when only the fields of a section together hold every word, the whole section shows. The catalog row of `CatalogMenu` was left as it is, since its default filter has no caller.

**All search fields.** "New" is a test of its own, "step" an addition to an existing one. Each case failed on `main` and passes on the branch. Times are local.

| Field | State | Case | Time |
| --- | --- | --- | --- |
| Catalog dialogs (`useCatalogFilter`) | Moved | `catalog-dialog.test.tsx`, new | 11 ms |
| Behaviour Tree: Add Decorator, Add Service | Moved | `behaviour-tree-editor.test.tsx`, new, on Add Decorator; both lists share the filter | 72 ms |
| Default filter of `CatalogMenu` | Moved | `catalog-menu.test.tsx`, new | 189 ms |
| Checklist dialogs | Moved | `checklist-dialog.test.tsx`, new | 35 ms |
| Tag picker | Moved | `tag-picker.test.tsx`, new | 70 ms |
| Global Search | Moved | `search-index.test.ts`, step | 6 ms |
| Homepage projects | Moved | `listed-projects.test.ts`, new | under 2 ms |
| Homepage templates | Moved | `homepage.test.tsx`, new | 80 ms |
| Homepage account settings | Moved | `subscription-billing.test.tsx`, new | 329 ms |
| Clone Project repositories | Moved | `clone-project-dialog.test.tsx`, new | 139 ms |
| Folder pickers | Moved | `content-browser-helpers.test.ts`, step | under 2 ms |
| Timeline tracks, actors and event tracks | Moved | `timeline-rows.test.ts`, new | under 2 ms |
| Tilemap palette: tiles, autotiles | Moved | `tilemap-editor.test.tsx`, new; "tile 12" changed (284 ms) | 83 ms |
| Scene Inspector: Filter Properties | Moved | `scene-details-panel.test.tsx`, step | 511 ms |
| Scene Inspector: Search Components | Moved | `scene-details-panel.test.tsx`, new | 60 ms |
| Prefab components | Moved | `actor-prefab-panel.test.tsx`, new | under 2 ms |
| Data Tree: tree | Moved | `data-asset-panels.test.tsx`, new | 50 ms |
| Data Tree: entries | Moved | `data-asset-panels.test.tsx`, new | 54 ms |
| Save Game fields | Moved | `save-game-panels.test.tsx`, new | 79 ms |
| Source Control Items window | Moved | `diff-panels.test.tsx`, step | 318 ms |
| Simulation Outliner and Inspector | Moved | `simulation-inspector.test.tsx`, new, one test for both | 133 ms |
| Play's object inspector | Moved | `play-inspect-tree.test.ts`, new | under 2 ms |
| Trace: snapshot | Moved | `trace-snapshot.test.ts`, new | under 2 ms |
| Trace: changes | Moved | `trace-editor.test.tsx`, step | 169 ms |
| Trace: log | Moved | `trace-view.test.ts`, step | under 2 ms |
| Profiler: scripts | Moved | `diagnostic-results-dialog.test.tsx`, step | 166 ms |
| Profiler: frame stages | Moved | `diagnostic-results-dialog.test.tsx`, step | 178 ms |
| Settings | Moved to the helper; the hyphen rule and the whole-word rule for keywords stay | None: already any order | |
| Assets panel | Already any order; follows the new signature of `folderPathMatches` | None | |
| `SearchDialog`, `SearchDropdown` and every picker on them | Already any order | None | |
| Content Browser grid and class tree, Outliner | Already any order | None | |
| Place Actors, Add Component | Already any order, with ranking | None | |
| Add Node | Left: keeps its ranking, by the brief; already any order | None | |
| Console completion | Left: completes one token as it is typed | None | |
| Name Contains of an asset query | Left: a script's exact input | None | |
| Rich text tag completion | Left: completion | None | |

## Item 2: manifest readers

Equal: a script compared the functions character by character before it moved them. `record`, `text`, `optionalText` and `list` are in `packages/assets/src/manifest-readers.ts`, which the package does not export. No new test; the extension tests cover the errors they throw. The wider replacement of record readers was not started.

## Item 3: syntax tree readers

Equal but for comments. They are in a module of their own, `apps/editor/src/lib/code-ast.ts`, with the `AstNode` type, so there is no import cycle. `code-async-calls.ts` and `code-object-refs.ts` imported two of them from `code-api-compile.ts` and now import from the new module. `code-loop-guard.ts` has a smaller node type and an `isNode` of its own; the brief does not name it and it was left.

## Item 4: `splitTopLevel`

Different, and visible. The handoff expected every annotation with `=>` to end as a Wildcard however it is split. That holds for all the inputs it lists, but not for a function type inside `Class<...>`: the editor declares `Class` with an unconstrained type argument, so `Class<() => Actor>` is valid, and it reads as a class reference. The splitter in `code-types.ts` counted the `>` of `=>` as a closing bracket, so it no longer saw what followed at the top level:

| Annotation | On `main` | Now |
| --- | --- | --- |
| `Class<() => Actor>` | Class reference | The same |
| `Class<() => Actor> \| null` | Wildcard | Class reference |
| `Array<Class<() => Actor>> \| null` | Wildcard | Array of class references |
| `Map<Class<() => Actor>, Actor>` | Wildcard | Map from class reference to Actor |

The table test was run on the old code first: these last three failed, and the other rows passed. The one kept is in `code-source.ts`, takes a separator and returns every part untrimmed; its callers trim. Its two older callers ignore empty parts themselves.

One more input reads differently: `Class<() => Actor, Actor>` was a class reference and is now a Wildcard, as `Class<Actor, Actor>` always was. TypeScript refuses both.

## Item 5: picker rows hook

Equal bodies. `useRegistryPickerAssets` is in `apps/editor/src/components/use-registry-picker-assets.ts`. No new test; the editors' tests and browser specs cover it.

## Item 6: `listedParent`

Equal logic. The form that takes the map is kept, in `apps/editor/src/lib/listed-parent.ts`, so that `prefab-preview.ts` does not bring in React. Nothing else in `prefab-preview.ts` changed. No new test.

## Item 7: `movableBuffer`

Equal but for line breaks. It is in `packages/core/src/movable-buffer.ts`. In the render package only `convert-fbx-to-glb.ts` changed: the copy went and one import came. The tests of both workers check which buffers move.

## Item 8: preview clock

`apps/editor/src/lib/preview-session.ts` holds the snapshot, its listeners, `changes`, the 0.1 s limit, play, pause and speed. Both sessions extend it. The Animation Graph adds its hold listeners, and its `tick` still refuses negative time. Two differences, neither visible:

- `setPlaying` with the value it already has did nothing in the Animation Graph and published in the Blend Space. The first is kept; both windows only call it with the opposite value.
- The Blend Space told a copy of its listeners, the Animation Graph the live set. The copy is kept, since it is safe when a listener leaves while it is told.

No new test; both sessions have tests of play, pause, speed and the limit.

## Item 9: left

The build tool cannot read the header through the codec. Node runs the Vite configuration, workspace packages stay outside its bundle, and `packages/assets/src/hasset.ts` imports its neighbours without a file extension, which Node does not resolve. The codec also imports the whole of the core package. This is the earlier session's finding from a probe configuration; it was not run again.

## Checks, on `122ffcef`

| Check | Result |
| --- | --- |
| Unit tests: every changed test, every test that names a changed module, the Code, Prefab, Outliner and extension tests, and the three files always run | 109 files, 2612 passed |
| Type checks: `core`, `assets`, `editor-kit`, `exporter`, `render` and the editor's four programs | Pass |
| eslint on the changed files | No errors, 8 warnings about fast refresh and the like |
| Policy tests: hygiene, CSS, dots between texts, verification, workflow runners, dependency versions | 27 passed |
| Public hygiene | No violations |
| Browser specs: 16 files, listed below | 35 passed, 1 skipped |

Browser specs: `engine-settings`, `font-msdf`, `global-search`, `panel-header-touch-sizes`, `p10-tilemap`, `p11-ai`, `p8-trace`, `tileset-autotiles`, `tileset-preview`, `tile-asset-thumbnails`, `scene-outliner-folders`, `anim-graph-preview`, `animation-events`, `blend-space`, `sprite-blend-space`, `extension-dialogue`. No browser test was added or renamed, so the pinned iPad list is unchanged.

The cases were run against `main` at `aa60f46d` in a second checkout. Where one test covers several fields, the later assertions were also run there without the first, and failed too. The new tests of `codeAnnotationValueType` take under 2 ms each. Every new or changed case is far below 1.5 s.

## Not tested

Safari, an iPad and a real screen reader. The browser was a slightly older Chromium than the one the repository's Playwright asks for.
