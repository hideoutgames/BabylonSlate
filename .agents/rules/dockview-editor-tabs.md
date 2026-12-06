# DockView asset editor tabs

An asset editor tab is a **DockView** document (`DockviewShell`), so its panels resize, dock beside each other and can take extra tabs later. Every asset document kind belongs in `DOCKVIEW_KINDS`; there is no non-DockView fallback page. The toolbar **Windows** menu works only for kinds in `DockviewDocumentKind`, so a disabled Windows menu or a missing panel means the wiring is incomplete.

## Required wiring, in one change

1. Add the kind to `DockviewDocumentKind` / `DOCKVIEW_KINDS` in `apps/editor/src/shell/window-catalog.ts`.
2. Add its `DockWindowDefinition[]` (stable `id`, `component`, Title Case `title`, `defaultPosition` relative to the primary panel) and the primary panel id in `DOCK_PRIMARY_PANEL`.
3. Register each `component` in `apps/editor/src/shell/panel-registry.tsx`: a Scene or Scene Layer window in `scenePanelComponents`, any other kind's panel with `lazyPanel` (`apps/editor/src/shell/lazy-dock-panel.tsx`) from the fitting family module in `apps/editor/src/shell/asset-panels/` (or a new family module there), so it loads on first use.
4. Build the panels with `PanelFrame`, under `apps/editor/src/panels/` or in the asset editor's own file; omit a title DockView already shows.
5. Mount `DockviewShell` for the kind in `apps/editor/src/components/document-workspace.tsx` with the real `documentKind`, never the scene or graph fallback. Import its editing provider from `apps/editor/src/context/`, never from the editor's panel module, which would pull the family into the Editor route (`boot-imports.test.ts` checks).
6. Map the asset type in `documentKindForAssetType` (`packages/core/src/document.ts`).
7. Cover the catalog in `apps/editor/src/shell/window-catalog.test.ts`.

`WindowsMenu`, `layout.json` persistence and the Focus fallback (`primaryDockPanel(kind)`) need no per-kind code; a restored layout takes each window's current catalog `title`.

## Rules

- Never use shadcn `Tabs` or hand-rolled split panes as the document layout. Nested `Tabs` may switch mutually exclusive modes inside one panel.
- Scene and Scene Layer modes (`SceneModeSelect` in the action bar) keep one layout per mode, saved separately in `layout.json` (`scene-document-layout.ts`). The modes with a Viewport share one mounted DockView relaid on a mode change and Script has its own, so a mode change never remounts the Viewport ([scene modes](../reference/architecture/scene-editing.md#modes-play-seed-and-simulation)); a Scene Layer layout saved flat before it had modes restores as its Design surface.
- Content Browser stays a pinned chrome tab, not a DockView document.
- Every *asset* document kind is DockView except Code (`code`): a Code tab is one full-tab code editor (`CodeAssetEditor`, rendered by its own branch in `document-workspace.tsx` inside `DocumentShell`), so it is not in `DOCKVIEW_KINDS` and has no window catalog, Windows menu, Focus keep-list or dock layout. Another single-editor kind follows the same pattern only when the user asks for a tab with no windows. The transient Text Editor tab (`text-editor`) is a plain page, not a DockView document, and is not in `DOCKVIEW_KINDS` ([document tab lifecycle](../reference/architecture/command-layer.md#document-tab-lifecycle)).
