# Audit of the asset types and the editor's tools, second part

Branch `agent/feature-audit-assets-s11b`, cut from `875268be09`, with `main` at `859684e809` merged in (`cb07d11951`). Checked at `9df6ad77fa`; only this file came after it.

**The 13 pages the first part did not reach and the 39 it reached in part have all been driven in the running editor. Fifteen faults are fixed and ten pages corrected. What could not be run here is named in each row and at the end; nothing is marked as working from reading the code alone.**

A development build was driven through its own controls in a browser: each page's steps were done as written, with undo, reopening and use in a graph or a scene where the page speaks of them. The parts that need a running game were left to the browser tests, which passed on the last commit.

## Faults fixed, the worst first

Each has a test that was seen to fail first, except the two marked.

| Commit | Was | Is |
| --- | --- | --- |
| `9c1fc946ca` | **Create Child Code** of a Code asset named `2D Door` wrote `extends 2D_Door`, which does not compile; other code could not find `_2D_Door` either until the parent was edited | The child extends the class the parent declares, and other code finds it |
| `5099985dc1` | A Data Tree's **Search Entries** searched the ids values are stored under: a single digit found nearly every entry, and an Enum value's or asset's name found none | It searches what the cells show |
| `5a7c41b681`, `9df6ad77fa` | The Skybox Creator's **Placement** (exact position, size, rotation, scale) was missing until the image had been dragged once: it read a field that nothing writes. The two commits go together; the second is only a type fix (not test-first) | It is there as soon as an image is picked |
| `88d7068118` | A Dialogue's Say nodes kept a Speaker's old name and color after the Speaker was saved | A node body starts again when an asset it names is saved, renamed or deleted |
| `baf93a7e58` | In the Timeline, choosing a track, an actor's row or a clip after a key left the key selected, so **Delete** removed the key | The last choice counts |
| `0783f2016e`, `61b0fc4420` | A read-only document, such as a built-in Font, took what was typed and dropped it, and its lists took Add, Move and Remove | Fields and lists are off, there and while Play is stopped |
| `3fa5364878` | Rename, Duplicate, Move, Copy to Folder and Delete were offered on read-only folders | Off, as in Unreal; the shortcuts say why |
| `4837b8ad40` | A new plugin started off, so the folder the page tells you to use was not there | It is on at once |
| `d3f9a4718c` | Search listed engine classes by identifier, `SaveGameComponent` | **Save Game Component**, still found by its identifier |
| `66154905c1` | The menu that adds an inherited function headed it **Parent: RichText2DLetterEffect** | **Parent: Rich Text 2D Letter Effect**, as the Inspector |
| `4772419d83` | **Not Hit Testable** and **D Pad X** | **Not Hit-Testable**, **D-Pad X** |
| `1fc405dd33` | The Dialogue node **Branch On Flag** | **Branch on Flag**, as its page |
| `e6a16c7bae` | The bundled plugin **EditorPrimitives** | **Editor Primitives** |
| `b709ccfa17` | Move Up and Move Down stayed on for a Behaviour Tree's only decorator | Off where there is nothing to pass |

`4772419d83` also corrects two node names on the Timeline page, which its message does not say.

None of these changes what a saved project holds. The ones a user will notice in a working project are the new plugin that starts on and the menus that are now off.

## Pages corrected

- **Font:** a pixel font keeps an MSDF atlas it already has, unused; an atlas named after another font asks first; everything is off for a built-in Font (`d3b905997f`). The storage page's rules for file names read as a paragraph again.
- **Plugins:** what Missing Dependency, Blocked Dependency and Dependency Cycle each mean (`73c4f5459c`); a new plugin is on (`4837b8ad40`).
- **Twelve scripting, component and AI pages** named the engine's parent classes by identifier where the editor shows **Editor Utility Object**, **Game Instance** and so on (`b5de32d299`).
- Timeline (`4772419d83`), Extensions (`88d7068118`), Content Browser (`3fa5364878`), Search (`d3f9a4718c`), Data Tree (`5099985dc1`), Models (`e6a16c7bae`).

## The seven matters the first part left for the owner

Measured by the owner's rule: a fault against the engine's own page or rules, or one Unreal plainly handles the other way, is fixed; what a reasonable owner could choose either way is asked.

**Built, as plain faults:**

- **1, a new plugin starts off.** The page's next step could not be done, and New Plugin already turned on Show Plugin Content to show the folder. Unreal enables a new plugin in the project that makes it.
- **4, search lists engine classes by identifier.** It broke the repository's own rule for display names; Unreal's pickers show display names. The test that pinned the identifier now pins finding by it.
- **6, EditorPrimitives.** The same rule. Its identifiers did not change, so projects that use it are not touched.

**For you, each with a recommendation:**

**A. An edited editor tool runs its new version only after the project is reopened.** An Editor Utility Object is a class of yours that the editor runs. Today, saving a change to one does nothing until you reopen the project, and the page says so. Unreal swaps the new version in and keeps the tool's current values, which is more work here than a restart; a plain restart would set its variables back to their defaults and run its startup events again, for example adding its results twice. That is why it is asked and not built. Options: keep it so; restart the tool when it is saved; or show a **Restart Tools** button when a running tool has changed. Recommended: restart when it is saved, because changing the list of tools already restarts them.

**B. A plugin marked Experimental can be switched on without the question.** Turning on such a plugin with its switch asks first. If its author turns on **Enabled by Default**, it is on with no question. Unreal does not ask in that case either, so it is not a fault. Options: leave it to the author; or ask once per project. Recommended: leave it.

**C. A Tileset forgets a typed tile size.** If you type a new **Tile Width** and close the tab before pressing **Confirm Tile Size**, the number is lost without a word. Unreal has no such button: the size applies at once. The button looks deliberate, since a new size rebuilds the grid and moves collision and autotiles, so removing it is your choice. Options: keep it; count a typed size as unsaved, so that closing asks; or apply it at once with Undo. Recommended: count it as unsaved.

**D. The Data Tree's Retained Values warning uses a field's older name.** Rename a Data Definition's field, then remove it: the warning names what the field was called when the entry was last changed. Small, and only seen in that order. Options: leave it, or store the name again on each rename. Recommended: leave it.

**New, found in this part:**

**E. A roughness image imports as Albedo.** The usage comes from words in the file name, such as `_normal` or `_ui`; the importing page tells you to set **Mask** by hand on roughness, metalness and occlusion images, and warns that roughness left on Albedo looks wrong at a distance. **Create Material** does know `Rock_rough`. This works as written, so it is not a fault. Options: keep it, or let words such as `rough`, `metal` and `ao` choose **Mask**. Recommended: let them.

**F. The Delete key does nothing in the lists of Enum members, Structure fields, interface methods and Data Tree entries,** although <kbd>Mod</kbd>+<kbd>D</kbd> duplicates there. No page promises it, and Unreal's Enum and Structure editors have no Delete key either. Options: keep it, or let it act as the trash button, with the same question for something in use. Recommended: add it.

The change to how display names are derived is on its own branch, `agent/label-names-s12c`. Two things seen here belong to it: a parameter named `sky tint` is listed as **Sky Tint**, the same as another named `Sky Tint`; and a Data Tree heads two columns **NewField** and **New Field 1**.

## The rows

"Spec" means a browser test that passed on the last commit (or on this branch's base, for the ones marked *base*).

### The 13 pages not reached before

| Page | Result |
| --- | --- |
| `docs/projects/dialogue.md` | fault fixed (`88d7068118`, `1fc405dd33`); works: both assets, every node, 1 to 8 choices, required fields, reopening, the class rows. Play: spec |
| `docs/scenes/streaming.md` | works: placing, Target Scene, a renamed and a deleted scene. Loading in a game: spec (*base*) |
| `docs/assets/font.md` | fault fixed (`0783f2016e`, `61b0fc4420`, `3fa5364878`), page corrected; works: import, atlas, fallbacks, pixel size, undo |
| `docs/projects/source-control.md` | works against the test build's stand-in host: link warning, sign-in, Publish, lock question, Changes, Items, Diff, commit without push, new branch, History, Revert. Pull with a conflict: spec (*base*). **Not reached:** a real host, a desktop folder with its own Git, tokens for other hosts |
| `docs/projects/extensions.md` | fault fixed (`88d7068118`); works: New and Edit Extension, twelve field types, all menus, commands, an extension that is off. **Not reached:** the game library in Play, export and import, the GLSL and Discord extensions |
| `docs/scenes/landscape.md` | works: creating, every tool, limits, foliage defaults. **Not reached:** the look of a painted layer |
| `docs/scenes/timeline.md` | fault fixed (`baf93a7e58`), page corrected; works: clips, tracks, keys, copy and paste, events, curves, playback |
| `docs/projects/storage.md` | works: the second-tab question in each form, deleting projects. **Not reached:** device folders and desktop windows |
| `docs/debugging/index.md` | works: Debug menu, breakpoints with a condition, stepping, Step Back, Simulate, Stats. **Not reached:** touch, Watches by hand |
| `docs/scenes/prefabs.md` | works: copies follow, overrides and Reset, a removed component coming back |
| `docs/editor/color-palettes.md` | works: colors, names, menus, deletion. Export and load: spec (*base*). **Not reached:** the Mixed Values swatch |
| `docs/scenes/actors.md` | works: groups, search, naming, attach and detach, several at once. **Not reached:** copying a component |
| `docs/scenes/scene-layers.md` | fault fixed (`4772419d83`); works: defaults, placing into a container, Visibility. **Not reached by hand:** canvas scaling, draw order |

### The 39 reached in part

| Page | Result |
| --- | --- |
| `docs/assets/plugin-settings.md`, `docs/projects/plugins.md` | faults fixed (`4837b8ad40`, `e6a16c7bae`), page corrected; works: dependencies added, removed, circular and missing, the Experimental question, off, delete. Export and import: spec |
| `docs/editor/search.md` | fault fixed (`d3f9a4718c`); works: actors, components, classes, assets, opening a result |
| `docs/scripting/editor-scripting.md` | page corrected; a graph tool added to the list ran when a scene was saved. A, above |
| `docs/assets/audio-mixer.md` | works as before; Play's volumes: spec |
| `docs/assets/global-event.md` | works: fields, unique names, calls that follow a rename, the question for a field in use. Play: spec |
| `docs/assets/global-parameter-collection.md` | works: a Material's node takes the name and type, a changed default shows at once. Set nodes in Play **not reached** |
| `docs/assets/material-instance.md` | works, whole page |
| `docs/assets/skybox-creator.md` | fault fixed (`5a7c41b681`); works: six faces, Cubemap, Fit to Net |
| `docs/assets/sound-attenuation.md`, `docs/assets/curve.md` | works: Create Curve From, dragged keys, several keys at once, undo |
| `docs/scenes/index.md` | works: the toolbar's keys, menus and Grid Settings |
| `docs/assets/particle-emitter.md`, `docs/assets/particle-system.md` | works: bindings, clashing names, joined parameters. Playing: spec |
| `docs/assets/particle-graph.md` | works: parameters, converting both ways, renaming, a knot |
| `docs/assets/save-game.md` | saving in Play: spec |
| `docs/assets/sprite-animation.md` | works: a sheet cut into cells, events, own durations. In a game **not reached** |
| `docs/assets/code.md` | fault fixed (`9c1fc946ca`); works: naming, problems list, children. **Not reached:** a missing source file, an outside editor |
| `docs/assets/data-tree.md`, `docs/scripting/data.md` | fault fixed (`5099985dc1`); works: sorting, Move to, pasting rows and refusing bad ones, the typed Read node with its path list. Reading in Play: spec |
| `docs/assets/behaviour-tree.md` | fault fixed (`b709ccfa17`); works: tasks, a changed Class keeping its settings, decorators, warnings, reordering, Wrap |
| `docs/assets/input-axis.md`, `docs/assets/input-action.md` | works: Listen, key combinations, duplicates, two axes. In Play: spec for the assets |
| `docs/assets/skeleton.md` | works: the bone tree, sockets and refused names. **Not reached:** Retarget and Assign Skeleton |
| `docs/assets/timeline-clip.md`, `docs/assets/timeline.md` | proxies and bound clips: spec |
| `docs/assets/model.md` | works: import with collision meshes, colliders, a placed Model that collides |
| `docs/assets/texture.md` | works: import and the usage from the name. E, above |
| `docs/assets/animation-graph.md` | works: states, transitions and their rules, State Alias, a live preview. A state's own graph **not reached by hand** |
| `docs/assets/tileset.md`, `docs/assets/tilemap.md` | works: tile size, collision, autotile pieces, all tools and keys, select, nudge, paste. C, above. **Not reached:** transitions between autotiles, unbounded maps |
| `docs/scripting/structures-and-enums.md` | works: every Enum node is there; a member in use asks, and its values change in the other asset |
| `docs/assets/prefab.md` | works through the Prefabs page above |
| `docs/projects/index.md` | works: backup, import beside a project of the same name, two damaged files listed with the page's own words |
| `docs/editor/content-browser.md` | fault fixed (`3fa5364878`); works: Select, dragging two assets into a folder, thumbnails |
| `docs/assets/material.md` | works: Create Material from three named Textures, Preview Node, Convert Pin, a named reroute |
| `docs/assets/class.md` | works: windows, defaults, a component, a child |
| `docs/editor/undo-and-saving.md` | works: auto-save ran one minute after an edit, as set; recovery after a reload. **Not reached:** a file changed by another app |
| `docs/editor/settings.md` | works: Keybinds with a conflict and a reset. The Assets page was **read**, not changed |

## New tests and their times

All between 1 and 240 ms, measured one by one: `timeline-panel` 212, `hyphenated-choices` 89, `extension-graph-panels` 94, `engine-extensions.dialogue` 2, `content-browser-workspace.grid` 238, `document-workspace.read-only` 151, `named-list-editor` 147 and 24, `entry-list-editor` 19, `font-editor` 13, `search-index` 4, `search-catalog` 1, `project-plugins-settings` 161 and 170, `skybox-creator-editor` 16, `data-asset-panels` 129, `behaviour-tree-editor` 114, `create-project-asset` 1, `code-class-name` 4 and 1. None waits for a number of frames.

Changed on purpose: the `overridable-functions` and `editor-primitives` tests expect the new names; three `texture-editor` tests named fields that no import writes and now use the real ones; `p13-plugins.spec.ts` no longer clicks the switch of a new plugin, and still checks that it is on.

## Checks on `9df6ad77fa`

- Unit tests of the changed files and of the files that use them: 2,657 passed in 94 files. The project service and the documentation tests: 585 in 21. The three always-run files: 55.
- Type checks of `packages/assets`, `packages/editor-kit`, `apps/player` and the editor's four programs pass. ESLint on the changed files: no errors, two warnings that were there before.
- `pnpm test:tooling`: 315 passed. Public hygiene: no violations, commit messages included. The documentation site builds.
- Browser tests: 47 passed on the last commit (24 specs, among them the changed `p13-plugins`), and 30 on the branch's base before the first fix. They ran in Chromium 1243; the repository pins 1260, which is not on this machine.
- Not run, as asked: the whole unit suite, coverage, all browser tests.

Skills used: writing-tests, wait-efficiently, editor-ui-components, shadcn, babylonjs.

## What is left

Only the parts marked **not reached** above. Most need something this machine does not have: a real Git host, a desktop or tablet app, a touch screen, or another program editing the files. The rest could be driven here with more time: extension export and import, component copying, autotile transitions, unbounded Tilemaps, Retarget, and Set Global Parameter in Play.
