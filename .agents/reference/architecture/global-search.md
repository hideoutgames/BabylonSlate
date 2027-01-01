# Global Search

Project-wide search (toolbar and `Mod+K`): the on-demand `ProjectSearchIndex`, its lifecycle, ranking, UI rules and navigation.

## Ownership

| Area | Source |
| --- | --- |
| `ProjectSearchIndex`, entry kinds, ranking, `DEFAULT_SEARCH_LIMIT` (80) | [`packages/assets/src/search-index.ts`](../../../packages/assets/src/search-index.ts) |
| Header + `document` chunk range read (`readStoredAssetDocument`) | [`packages/assets/src/asset-document.ts`](../../../packages/assets/src/asset-document.ts) |
| Rebuild orchestration and open targets | [`apps/editor/src/context/project-search-context.tsx`](../../../apps/editor/src/context/project-search-context.tsx) |
| Dialog | [`apps/editor/src/components/global-search-dialog.tsx`](../../../apps/editor/src/components/global-search-dialog.tsx) |

## Why a second index

The asset registry is header-only and must never open payloads to scan a project. Search needs actor names, node titles and member names inside Scene, Scene Layer, Class and Script Interface `document` chunks, so it reads those small JSON chunks on demand; a Code asset's methods come from its header (`payload.codeMethods`); texture, mesh, audio and other binary bytes stay unloaded.

| Layer | Reads | Answers |
| --- | --- | --- |
| `AssetRegistry` | `.hasset` headers | guid, type, name, path, parentClass, dependencies |
| `ProjectSearchIndex` | headers + Scene, Scene Layer, Class and Script Interface `document` chunks | substring hits over assets, actors, components, functions, variables, graph nodes, classes |

## Entry kinds and targets

| Kind | Source | Opens |
| --- | --- | --- |
| `asset` | header name, type, path, guid, parentClass; description `<assetTypeLabel>, <path>` (extension titles through the `extensionAssetTypeTitle` option) | Document tab when `documentKindForAssetType` maps it, else Content Browser reveal |
| `actor` / `component` | Scene and Scene Layer `actors[]` and their `components[]` (target `sceneType` picks the tab kind). A component is labelled with its own name, else its type's (`componentLabel` option, `componentTypeLabel` in the editor) | Scene or Scene Layer + select the (parent) actor |
| `component` | A Class's own `components[]` (its Prefab; inherited ones are the parent's), labelled the same way | `class-component` target: the Class, with a focused diagnostic naming the component, which `DiagnosticSelection` selects |
| `function` | `members[]` of kind `function` in a script; Script Interface `methods[]` | `script-member` target: the function's graph at its Input node (`nodeId`). A method opens its Script Interface |
| `function` | A Code asset's `codeMethods` (its methods that are not engine members), by source name, with the name graphs show as a keyword. An open tab's unsaved ones ride on its overlay (`openCodeMethods`) while the Code tools are loaded and the source parses | `code-method` target: the Code tab, which finds the method in its own source and moves to its line |
| `variable` | `members[]` of kind `variable` and `dispatcher` in a script | `script-member` target: selects the member (`PendingScriptSearchFocus`); a local variable (`functionId`) opens its function's graph at the Input node |
| `graph-node` | A script's Event Graph `nodes[]` and every `functionGraphs[*].nodes[]`: the title the canvas shows (`nodeTitle` option, `searchNodeTitle` in the editor), with the members and Global Events it refers to as they are called now, not as its document stored them (`currentScript` rebuild option, `currentSearchScript`), type and the type's own title (`nodeTypeTitle`), id, short string properties. A custom event is its node, never listed twice | The script + focus node (the Graph panel opens the function tab that owns it, `graphOwningNode`) |
| `class` | Class headers + catalog engine class ids, labelled by its asset's name, an engine class by `classLabel` (`searchClassLabel` in the editor: its display name); the id is found as the name is, and is the row's `tooltip` where it is another text; the dialog adds the folder to Classes of one name among the results (`classListLabels`) | Class graph tab; catalog-only ids are informational |

A script is a Class document, or the `script` of a Scene or Scene Layer document; a target's `host` names which, and a Scene's or Scene Layer's opens in its Script mode (`opensScriptMode`), an actor or component in Design when the Scene is in Script mode. The document's workspace does this once it is there (`PendingSceneSearchFocus`, `PendingScriptSearchFocus`), as another Scene opens only after the open one's unsaved changes were asked about; **Cancel** there drops the result and the node it would have opened at (`dropSearchResult`). A node's or member's description also says which graph or kind it is; a query matches only its path there, so a function's name finds the function and its Calls, not every node inside it. A Class an extension declares (`isExtensionGeneratedRootId`) is listed by name alone: it has no tab.

Navigation reuses existing APIs (`openDocument` / `setActiveDocument`, `setSceneMode`, `selectActor`, `setSelectedMemberId`, `setFocusDiagnostic`, Content Browser folder + tile selection); do not add parallel open paths.

## Lifecycle rules

- No warm index: do not build on project open, keep it across edits, upsert continuously or rebuild on import.
- Rebuild when the dialog opens, including open-document JSON so unsaved edits are searchable.
- Rebuild is async and chunked in time-budgeted slices (no frame-per-asset waits, no WKWebView freeze). It reads up to four documents ahead but adds entries one asset at a time in registry order; a failed read leaves that asset header-only. A small document takes one storage call: the indexed size lets the header's read bring the document with it (`readStoredAssetChunk`).
- Each rebuild publishes an isolated snapshot only while current. Closing the dialog or a newer open cancels it and keeps the last snapshot; Close Project clears the index and invalidates pending work.
- Reads use the asset's root storage (`registry.storageFor(rootId)`), so enabled plugin content is searchable and disabled plugins are absent. Reads never touch the navmesh or reverb chunks and never charge the registry payload account.
- In memory only. Not indexed: ExecuteScript bodies, Code sources, binary payloads, any on-disk cache.

## Query

- Case-insensitive substring; an empty needle returns nothing.
- Lowercased label, description and keywords are stored at index time, never per keystroke.
- Rank tiers: exact label, label prefix, label substring, description, keyword; ties use `localeCompare`, then index order. `query` fills the cap tier by tier with a bounded sorted buffer instead of sorting every match.

## UI rules

- Toolbar button left of Settings (`global-search`), disabled with no project. `Mod+K` toggles on desktop.
- Large centered `Dialog` with fixed height (`h-[min(90svh,52rem)]`); results scroll in a native scroller (`global-search-results`). Keep the ~80-hit cap and do not window-virtualize this list.
- While indexing, show the pending empty state (`global-search-pending`) and hide stale results; queries wait for the snapshot.
- Results render from `useDeferredValue(needle)`; Enter and Up/Down re-query synchronously when the list lags the typed text. Enter is ignored during IME composition and while indexing.
- Results are grouped by kind with the Content Browser type icon and color. Focus stays in the query; Up/Down crosses groups, Enter opens, Escape closes, and the footer shows the keys as `Kbd`.
