# Assets decisions

Branch `agent/assets-decisions-s12g`, cut from `9df6ad77fa`, with `main` (`c324aa54f6`) merged in at `bab684d09c`. Checked at `85ad061578`; only this file came after it.

**All seven review findings and the owner's answers A, C, E and F are in, each with a test that failed first. B and D stay as they were.** Nothing is open from this round, and there is nothing new for the owner to decide. Two steps to look at are marked **Look at** below: the Tileset size field refuses some numbers, and Mask is read from the end of a name, not from anywhere in it.

## Commits

| Commit | Item | What it does |
| --- | --- | --- |
| `8355afc4ab` | A1 | An exported game holds a Code class that was never edited or was renamed before its first edit |
| `8bf5aabc5b` | Found on the way | A new Code asset's file no longer holds a second copy of its source |
| `e669fb15df` | A2 | Create From Template writes `class _2D_Gate extends _2D_Door` |
| `fea02c671c` | A3 | The shared editing controls are off where the editor is read-only |
| `64e5923865` | A3 | Every asset editor turns off what would edit |
| `27d5a23716` | A4, A5 | Collections and numbers in a Data Tree are shown and searched by one function |
| `a03ed17b2a` | A6 | Choosing keys clears the chosen row |
| `784941b875` | A7 | An engine class ranks first by its exact name in code; three lists name classes in words |
| `d32bfb3ead` | B-C | Tile Width and Tile Height apply when the field is finished |
| `f7c1b4379f` | Found on the way | Create Material reads Normal, Roughness and Metallic Textures as data |
| `84a1869774` | B-E | Names choose Mask, by the rule Create Material uses |
| `bc1bc52a0a` | B-F | The Delete key in four lists |
| `97c5f8283a` | B-A | Restart Tools |
| `85ad061578` | Tests | The three slowest new tests have a time limit |

A4 and A5 are one commit because one function makes both texts.

## Review findings

**A1, the exported game.** The test exports the game, not only its dependency list. Before the fix, the exported game **did not contain `2D Door`'s class at all** when other Code named it as `_2D_Door`, while Play had it. The same happened to a Code asset renamed before its first edit, which the review did not name. Both now export the same source that Play runs. A new Code asset's header records the class its source declares.

**A2, Create From Template.** Both names come from the same function as everywhere else. The message that a class must extend its Parent names `_2D_Door` too.

**A3, read-only windows.** The sentence in `plugins.md` is true now, and says how a new window follows it. The rule also covers a case the review did not name: a file that a teammate has locked, until **Edit Anyway**. See [Windows checked](#windows-checked).

**A4, collections.** An Array shows `Fire, Ice`, a Map `Fire: 0.5`, and a Structure `Damage: 12, Element: Fire, Icon: Ember`. Empty ones show **No Items** and **No Entries**. No stored id or JSON is shown or found any more.

**A5, decimals.** A number is found as it is stored and as fields show it: `0.67` and `0.6666`, `1.50, 2.00, −3.00` and `1.5 2 -3`. A typed `-` finds the minus sign that cells show.

**A6, Timeline.** Choosing a key clears the row, so a second Delete removes nothing. Set Key by its shortcut then keys the key's own track: checked with another actor's row chosen first. The Curves view shows the chosen keys' track. The same holds for pasted keys and **Select All Keys**.

**A7, search and lists.** A class row's id counts as its name, so `SaveGameComponent` comes first. The test has 100 actors that mention the class and the list's limit of 80. By the display names rule, all three lists were wrong to show an engine identifier: they now say **Scene Layer Actor**. A project Class keeps its own name.

## The owner's answers, as built

**Restart Tools.** It sits in the main toolbar, right after **Compile**, in every tab: a tool can change from its Class, a library or a Pull. It is the last control of its group, so it moves no other control when it appears.

- It appears about half a second after the last edit, saved or not, when the tools' compiled code differs from what runs.
- Moving a node is no change. Undoing the edit takes the button away.
- A listed tool that did not compile and now does also brings it up.
- Pressing it shuts all tools down (**Event On Editor Shutdown** runs) and starts them with fresh variables.

I drove this in the real editor with the Feature Test's tool. That run found a fault the tests had missed: moving a node offered a restart, because the first edit retitles an old node. It is fixed and has a test.

**Tile size: what went wrong before the button.** `git log -S` finds nothing useful in this shallow clone, so I read the history on GitHub. The button came with `4d58360c50` on 9 September 2026. Before it, both fields applied **every key press**:

- Typing `32` over `16` first cut the sheet into 3-pixel tiles. Each digit rebuilt the grid and was its own Undo step.
- A `0` on the way counted as 16, the default, and the sheet was cut to that.
- A larger number on the way, such as `640`, left one tile. The other tiles lost their collision for good, also when the number then became smaller.

The first test types exactly those steps. It fails on the button's code and on the code from before the button. Now nothing applies until Enter or leaving the field, the text stays as typed, and one Undo puts back collision and autotiles.

**Look at:** `0` used to be clamped to `1`. On a 2048-pixel sheet that makes 4.2 million tiles, about 5 seconds and 230 MB here. The field now refuses a size below 1, or one that makes more than 262,144 tiles (a 4096-pixel sheet of 8-pixel tiles), says why, and puts back the size from before.

**Names choose Mask.** One function reads a name for import and for Create Material: `textureMapName`.

- **Mask:** `roughness`, `rough`, `rgh`, `metallic`, `metalness`, `metal`, `mtl`, `ambientocclusion`, `occlusion`, `ao`.
- **Normal:** also `norm`, `nrm` and `nor`. Create Material already wired those as normal maps, but import made them Albedo.
- The word follows `_`, `-`, `.` or a space, or starts with a capital (`RockRough`). Create Material did not read capitals before, although import did.

**Look at:** the word must **end** the name, as Create Material's rule has it. So `metal_plate` and a file named only `metal` stay Albedo: they are pictures of metal. Read anywhere in the name, those words would turn such pictures into Mask. The importing page lists the words and says this.

**The Delete key.** It runs the trash button's own handler, so the question for a member in use is the same. In the Data Tree it works in the **Tree** and in the **Entries** table, and always asks, as **Remove Subtree** does. A text field with the focus keeps the key. The buttons and menus show the shortcut.

## Found on the way

- **Create Material made surfaces too shiny and normals wrong.** It read Roughness, Metallic and Normal Textures as sRGB colors, against the Texture Sample page. A roughness of 0.5 was used as about 0.21. Materials made before keep their old setting: set **Color Space** to **Data (Linear)** in their Texture Samples.
- **A new Code asset stored its source twice**, against the reference.

## Windows checked

I checked them in two ways.

**In a real browser**, a script opened 52 assets of 51 types in a session that takes no edits, pressed every enabled button, menu item and shortcut, and recorded each edit that was tried and refused. Before the fix, 34 editors tried at least one. The last full run, at `64e5923865`, found none and nothing timed out. Code and Scene were added after the first run, so the table leaves them out. I ran Code, Data Tree, Input Action, the Timeline types, Tileset and Sprite again at the end: none.

| Tried edits before | Tried none before |
| --- | --- |
| Animation, Animation Graph 2D and 3D, Audio, Audio Mixer, Blackboard, Blend Space, Class, Color Curve, Data Definition, Data Tree, Enum, Float Curve, Global Event, Input Action, Input Axis, Material, Material Function, Model, Particle Emitter, Scene Layer, Script Interface, Skybox Creator, Sound Attenuation, Sprite, Sprite Animation, Sprite Blend Space, Structure, Tilemap, Tileset, Timeline Clip 2D and 3D, Vector Curve, Water | Audio Channel, Behaviour Tree, Camera Shake, Font, Global Parameter Collection, Material Instance, Particle Graph, Particle System, Prefab, Render Target, Render Target Texture, Save Game, Skeleton, Texture, Timeline |

Four things that only the second run found were fixed before the last: the Behaviour Tree's node menu, a Data Tree's **Default Definition**, an emitter's value mode, and a Scene's draw order field and snap switch.

**In tests**, a helper presses every enabled command in the real windows, first read-only, then not. It is used in 23 test files. 29 tests of this item failed on the old source. The viewport's gizmos have a test of their own in the engine.

Search fields, preview playback and sample text stay open, because they edit nothing.

Not covered: an extension's own editor. It has to read the read-only state itself, as before.

## Checks

At `85ad061578`:

| Check | Result |
| --- | --- |
| Unit tests of the changed files and every test that imports one, with the three that always run | 230 files, 5,776 passed, 2 skipped |
| Docs page tests | 11 files, 116 passed |
| Tooling | 315 passed |
| Browser specs: Tileset preview and autotiles, data assets, Data Tree entry, type editors, Tilemap, toolbar overflow, search, Code asset, plugins, breakpoints, Timeline Clip proxy, keyboard paths | 13 files, 35 passed |
| Types: assets, editor-kit, render, edit, the player, and the editor's four programs | Clean |
| ESLint on the changed files, public hygiene (tree, range and messages), docs build | Clean |

- **Browser version:** the project pins Chromium 1260; this machine has 1243, so the browser specs ran on that.
- **New tests' times:** 78 cases take 23.4 s together. Three take more than 1.5 s and have a limit of 15 s: the read-only Tilemap (2.8 s), Restart Tools (1.8 s) and the read-only autotiles (1.6 s).
- **Skills used:** writing-tests, wait-efficiently, editor-ui-components, shadcn, babylonjs.
- Not run: the unfiltered unit suite, coverage and `pnpm verify`, as asked.
