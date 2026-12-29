# Data Tree Entry: report

Branch `agent/data-tree-entry-s9a1`, cut from `main` at `aa60f46d`. Head before this report: `f7e6c824`. All 21 steps are built; nothing was left out. The browser test passes with its seven steps.

Skills used: editor-ui-components, shadcn, writing-tests.

## Commits

| Commit | Holds |
| --- | --- |
| `4537c449` | Core, scripting, assets, exporter, graph-ui and runtime packages: the Structure, the resolver, translation, dependencies, clearing, pin storage and preview (steps 1 to 6 and 10 to 14) |
| `9c8fc4fa` | Editor translation and checks: the index, Play, export, compile, Save Game, `data.missing_entry` (steps 7 to 9 and 21) |
| `7a8265aa` | Editor UI: the rows, the Entry field, pins, Data Definition field type, Save Game picker (steps 15 to 20) |
| `3bdec362` | A fix found on the way: Utility graphs that write an entry (below) |
| `51f3a530` | Feature Test |
| `5132b138` | User docs and agent reference |
| `7b9d9b4e` | Browser test |
| `c9b9b8c6` | Two more tests: the Save Game panel's picker, the export closure |
| `f7e6c824` | Fixes a type error in the browser test |

`4537c449`, `9c8fc4fa`, `7a8265aa` and the head pass the editor's type check. **`7b9d9b4e` and `c9b9b8c6` do not pass the browser test program's type check**; `f7e6c824` fixes it. The other three commits in between were not type checked alone.

## Steps that differ from the plan

Steps not listed are built as written.

- **1, 7: the index also holds each tree's name.** The warning is worded as the data nodes' is, which names the tree, and the reporters have no other source for it.
- **4: the leaf's fields are still checked.** The value is one value and its id is never an unknown field, but a Tree that is gone or of another type is still reported in a Data Tree.
- **6: the player does not build the index.** The running game's data catalog called `dataTypeSchemas` twice; the second call now leaves Data Trees out.
- **9: builder 4 is one level lower.** The index is made in `collectGraphTypeAssets` and passed on by `typeSchemasFromGraphAssets`, not in `projectTypeSchemas`. Play's Class Default checks and Utility graphs' data nodes use those functions too and would otherwise have read stale paths. `play-content-service.ts` and `export-game.ts` are untouched.
- **10: the Save Game branch is also in the exporter's closure** (`packages/exporter/src/closure.ts`), which has its own list of a Save Game's asset values.
- **15: the hooks live in `apps/editor/src/context/data-tree-catalog-context.ts`**, not in `graph-pin-defaults-provider.tsx`, which provides them. The row builder is used by plain logic modules, and importing the provider there would make a cycle. There are two hooks, so that editing an entry's values does not re-render the readers of the paths.
- **16: the rows need an asset picker.** A host without one gets no rows, since no Tree could be chosen. The Save Game panel had none for a Structure's fields: it has one now, which also makes Asset fields of other Structures there pickable. The three switches read the index from the schemas they already take, so six panels pass the live index.
- **21: a missing entry in a Data Tree names its field** (`Units › Scout › Weapon`), which needed a small option on the document walk.

**Found on the way.** A Utility graph's Update Data Entry merges records, so writing another entry's path would have kept the old entry's id beside it, and the editor would have shown the old entry. The value is now replaced whole (`editor-data-authoring.ts`).

No node changed and no generated file changed.

## Decision 3: how the game holds a Data Tree

By dependency, not always. The export packs what its start scene and always-packaged folders reach through `dependencies`; a scene loads only what it reaches through `requiredDependencies`. So a tree named only by a Save Game field ships but is not loaded, exactly as a top-level asset value there. Reading its entry needs the tree loaded another way, with Load Asset (Async) or Read Unknown Data Entry (Async). The user docs say so. A tree named only inside another Structure of a Save Game field is not looked for, as decided, so nothing makes it ship.

Decision 2 needed no change. The new case in `graph-validation.data.test.ts` confirms it: with Tree and Entry Path wired from the value's Break, Read keeps the Data Definition chosen on the node.

## The three open questions

- **Rows outside `GraphPinDefaultsProvider`:** none. The editor has one React root, and the provider wraps the whole editor layout.
- **Code fields:** cannot be of an engine Structure type. A Code annotation resolves Structures from the project's assets only, and a type name must be an identifier, which "Data Tree Entry" is not. It would need engine Structures declared for Code under identifier names, and a value row with a picker on Code Components.
- **`origin/agent/arch-compile-inputs-s8a2`:** still holds. Play and export both pass `dataAssets` to compile, now from its shared compile inputs; both still filter by `RUNTIME_VALUE_CONTEXT_TYPES`; export still builds its schemas with `dataTypeSchemas` over a catalog with Data Trees. A trial merge with it, and with `main` (which has moved on), shows no conflicts. The merged result was not built or tested.

## New tests

The code was written before the tests. Each case was then run against the sources without the change. All failed, except "hands the game the stored path without an id", which describes behaviour that must stay as it was. "Keeps the id when a Structure holding the value is completed" passed without any of the change; it fails when only its line in `type-defaults.ts` is removed.

| File | New cases | Slowest, local |
| --- | --- | --- |
| `packages/scripting/src/engine-types.test.ts` | 1 | under 1 ms |
| `packages/scripting/src/type-member-values.test.ts` | 11 | 1 ms |
| `packages/scripting/src/data-values.test.ts` | 3 | under 1 ms |
| `packages/graph-ui/src/pin-default-value.test.ts`, `pin-default-preview.test.ts` | 2 | under 1 ms |
| `packages/assets/src/asset-dependencies.test.ts`, `data-asset-refs.test.ts`, `clear-asset-refs.test.ts` | 4 | 1 ms |
| `packages/exporter/src/closure.test.ts` | 1 | under 1 ms |
| `apps/editor/src/lib/runtime-document-values.test.ts` | 3 | 1 ms |
| `apps/editor/src/lib/graph-inspector.test.ts` | 7 | 1 ms |
| `apps/editor/src/lib/type-value-diagnostics.test.ts`, `save-game-catalog.test.ts` | 2 | 4 ms |
| `apps/editor/src/components/data-tree-entry-picker.test.tsx` | 3 | 32 ms |
| `apps/editor/src/context/graph-pin-defaults-provider.test.tsx` | 2 | 110 ms |
| `apps/editor/src/panels/save-game-panels.test.tsx` | 1 | 134 ms |
| `apps/editor/src/services/graph-validation.data.test.ts`, `class-model.values.test.ts`, `script-compiler.test.ts`, `export-game.test.ts`, `editor-data-authoring.test.ts` | 5 | 14 ms |
| `e2e/data-tree-entry.spec.ts` (desktop only) | 1 | 19 s |

The graph checks are in `graph-validation.data.test.ts`, beside the Data and Enum cases, not in `graph-validation.test.ts`. The Feature Test gate has no new case: its existing `main` case now also requires the printed line `Starting Item Weapons/Sword is Iron Sword`, and was not run without the change. The variable stores a path no entry has, so that line proves the id is followed.

## Checks

| Check | Result | Ran on |
| --- | --- | --- |
| Unit tests: changed files, their users, the three always-run files, the Feature Test gate, `node-api.test.ts` | 140 files, 3409 passed | `c9b9b8c6` |
| Type check: core, scripting, assets, graph-ui, exporter, runtime, editor (4 programs), player | passed | `f7e6c824` |
| eslint on changed files | 0 errors, 1 warning (fast refresh, there before) | `c9b9b8c6` |
| `pnpm lint:promises` | passed | `c9b9b8c6` |
| The six policy tests | 22 passed | `c9b9b8c6` |
| `check-public-hygiene.mjs` | no violations | `c9b9b8c6` |
| Docs site build | passed | `c9b9b8c6` |
| Browser specs, 13 files | 21 passed, 0 flaky | `f7e6c824` |

`f7e6c824` changes one line of the browser test only, so the results from `c9b9b8c6` still hold.

Browser specs: `data-tree-entry`, `data-assets`, `save-game-parity`, `save-game-workflow`, `palette-color-variable`, `color-palettes`, `feature-test-smoke`, `graph-compact-nodes`, `inspector-two-tabs`, `multi-select-inspector`, `class-member-clipboard`, `array-by-field-nodes`, `scene-layer-spawn`.

## Not confirmed

- In a real browser only a Class variable, a pin and Play were tried. Structure fields, Arrays, Maps, Save Game fields, Data Definition fields, placed actors and Keep Simulation Changes are covered by unit tests.
- No touch device or phone layout was tried, and no exported game was run with such a value; the export test reads the shipped files.

## Worth knowing

- After a rename the stored path stays the one picked, until the entry is picked again. If the entry is then removed, the row and the warning show that older path, as the last picture does (Sword, not Blade).
- The Entry pin of Make and Set Members shows **Missing Entry** in its control, but no warning is reported for it, since the plan lists only values of the type. Data nodes do report theirs.
- A value whose tree is not in the project at all (removed outside the editor) gives no `data.missing_entry`; its Tree row shows an unresolved asset.

## Pictures

Taken from the running editor.

The two rows with an entry picked:

![Inspector rows](pictures/inspector-rows.png)

The entry picker open:

![Entry picker](pictures/entry-picker-open.png)

A pin of the type with both pickers:

![Pin pickers](pictures/pin-pickers.png)

The missing state and its warning:

![Missing entry](pictures/missing-entry.png)
