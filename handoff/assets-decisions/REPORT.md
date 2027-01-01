# Assets decisions

Branch `agent/assets-decisions-s12g`, cut from `9df6ad77fa`, with `main` (`c324aa54f6`) merged in at `bab684d09c`. The Restart Tools round below ends at `8f5ed06d8b`; the rounds before it were checked at `94d3af677d`.

**The follow-up round is in: S1 to S7, each in its own commit with a test that failed first.** Everything from the round before it stands. Nothing is open, and there is nothing new for the owner to decide. One step to look at: with the bare word `metal` gone from the one rule, **Create Material** no longer wires `Rock_metal` as Metallic either, which it did before this branch.

## Restart Tools round

**All points are in. The clean branch is `agent/restart-tools-s14e`, cut from `main` (`f78f036949`), head `704f9e5f2e`, with no report in its history.** It holds the three Restart Tools commits and the three below. The one conflict was solved as the reviewer said.

| Here | On the clean branch | Point | What it does |
| --- | --- | --- | --- |
| `5d71b448f3` | `3eb8c27c57` | B1 | A save of an unrelated Class or Code asset compiles nothing |
| `b27d494334` | `e20cd322c6` | B2 | A new Parent Class counts as a change of the tools |
| `ceb43237df` | `704f9e5f2e` | B3, should-fix | The tools' assets are followed by id; the Save Game; tools that do not start |
| `8f5ed06d8b` | Not there | Curve row | An open curve row stays open when read-only starts or ends |

**Take `8f5ed06d8b` with `a131279c8f`.** It changes lines that `a131279c8f` adds, and `main` does not hold that commit yet.

- **B1.** Confirmed. Classes are compared as a set. The test saves through `ProjectService`, checks that the registry did put the saved file last, and the other test's stand-in registry does so too now.
- **B2.** Confirmed. Each Class and Code asset is compared with its Parent Class. So a new parent of an open tool counts, one of its parents' new parent, and a Class that becomes an Editor Function Library.
- **B3.** Confirmed. The test renames, edits, moves, edits again and deletes a used Enum with its tab closed. An asset that a tool names and that is missing is listed too, so it counts when it comes back.
- **The default Save Game** is in the set now, and the test asks for it by name.
- **Tools that do not start.** The old code compiled them six times in six seconds in the test. Now they wait until one of their files changes. In one rare case the compile itself stops before it can say what it read; then any changed asset or open tab counts, once.

Measured again in the real editor (development build), 12 times each. For saves, each was a real Save All, and the registry put the saved file last all 12 times:

| | Edit, unrelated Class | Edit, a tool's own file | Save, unrelated Class | Save, a tool's own file (open) |
| --- | --- | --- | --- | --- |
| Feature Test (537 assets) | 0.04 ms, at most 0.10 | 11.6 ms, at most 17.6 | 0.25 ms, at most 1.05 | 0.26 ms, at most 0.48 |
| 500 Classes (544 assets) | 0.03 ms, at most 0.06 | 7.6 ms, at most 11.9 | 0.40 ms, at most 0.73 | 0.40 ms, at most 0.85 |
| Tools compiled | Never | Once, when editing pauses | Never | Never: the edit before it was already looked at |

A save costs a little more than an edit because the registry's list is a new one then, and is read through once.

Checks on `agent/restart-tools-s14e` at `704f9e5f2e`:

| Check | Result |
| --- | --- |
| Unit tests of the changed files and every test that imports one, with the three that always run | 170 files, 3,025 passed |
| Tooling | 315 passed |
| Browser specs: toolbar overflow, Simulation, plugins, Code asset | 4 files, 16 passed, 1 skipped |
| Types: the player and the editor's programs | Clean |
| ESLint on the changed files, public hygiene (range and messages), docs build | Clean |

On this branch at `8f5ed06d8b`: 15 test files around the property grid, curves and the tools, 272 passed; types and hygiene clean.

## Follow-up round

| Commit | Item | What it does |
| --- | --- | --- |
| `c1223dc373` | S2 | An edit of a file the running tools do not come from no longer compiles them |
| `1f93098d5a` | S1 | Restart Tools is hidden while a game runs or is prepared, or the project takes no edits |
| `a131279c8f` | S3 | Curve keys and gradient stops can be selected and read in a read-only editor |
| `b88d138485` | S4 | A read-only Class's component menu keeps its Events list |
| `7574147005` | S5 | The read-only state of the missing windows has tests, each both ways |
| `fce7643ba7` | S7 | The bare word `metal` names no map |
| `94d3af677d` | S6 | Import and Create Material read names by one rule |

**S1, Restart Tools during Play.** While a game plays, is prepared or simulated, or anything else locks editing, the button is hidden and nothing is compiled. When that ends, the offer comes back, and a change made meanwhile is looked at then. In the real editor the button went as Play was pressed, stayed away while the game ran, and was back after stopping.

**S2, what an edit costs.** The tools' compile now also says which files it read: the tools, their parents, the libraries and Code they call, the types those use, and a Class they name with its Animation Graphs. Each edit and each registry change first compares only those by reference. Only a change of one of them compiles, half a second after the last edit. A Class or Code asset that comes, goes or moves counts too, because a tool that could not start may have waited for it.

Measured in the real editor (development build), 12 edits each:

| Project | Edit of an unrelated Class | Edit of a tool's own file |
| --- | --- | --- |
| Feature Test (537 assets, 189 Classes and Code) | 0.03 ms, at most 0.07 ms; nothing compiled | 11.5 ms, at most 17.6 ms, once editing pauses |
| 500 Classes of 13 nodes (544 assets) | 0.02 to 0.11 ms, at most 0.28 ms; nothing compiled | 7.0 to 7.8 ms, at most 16.3 ms, once editing pauses |

These are for edits. Saves did compile the tools every time then (B1 above). The own-file times are with the tools' files open. I did not measure a project with a slow disk. The Restart Tools test uses fake timers now.

**S3, curves and gradients.** The keys and stops stay enabled; the drag, the editing keys and the fields are off. The Inspector turned its own curve and gradient rows off as well, so I fixed that in the property grid too: Reset and Paste on those rows stay off. The old test of these two controls held data in a shape they do not read. They drew no keys, and the test passed on nothing. It has keys now.

**S4, component events.** An implemented event opens its node. The others are off.

**S5, the missing windows.** Water, Skeleton (a bone and a socket selected), Skybox Creator, Particle System, Landscape Outliner and Settings, Foliage Outliner and Groups, post-process passes, spring bones, Sprite, the Tileset preview, a Scene's component cards, and Material Instance. The helper `whatEdits` tries everything twice, read-only and not. Each case names the commands that must edit in the second run, so a window the helper cannot reach fails. It now also types in fields and picks from asset pickers and lists. None of the 15 new cases found a fault. As a counter-check I made the helper ignore the read-only state: all 39 read-only cases in the 33 files then failed, the older ones too.

**S6, one rule.** `textureMapName` alone finds normal, roughness, metalness and occlusion maps, for import and for Create Material. `normal`, `normals` and `normalmap` count anywhere in the name, as import had it, and what is left names the surface: `Wall_Normal_01` joins `Wall_01`. The three statements are corrected. They were also wrong in a second way, which stays and is now said: import looks for the words of Pixel Art, Color Grading and UI first, so `HUD_Normal` imports as UI and Create Material still wires it as a normal map.

**S7, `metal`.** It is out of the rule, and out of both pages' lists. `brushed_metal` stays Albedo.

## Commits of the round before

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

`0` used to be clamped to `1`. On a 2048-pixel sheet that makes 4.2 million tiles, about 5 seconds and 230 MB here. The field now refuses a size below 1, or one that makes more than 262,144 tiles (a 4096-pixel sheet of 8-pixel tiles), says why, and puts back the size from before.

**Names choose Mask.** One function reads a name for import and for Create Material: `textureMapName`.

- **Mask:** `roughness`, `rough`, `rgh`, `metallic`, `metalness`, `mtl`, `ambientocclusion`, `occlusion`, `ao`.
- **Normal:** also `norm`, `nrm` and `nor`. Create Material already wired those as normal maps, but import made them Albedo.
- Words are split at `_`, `-`, `.`, spaces and digits, and where a capital starts one (`RockRough`). Create Material did not read capitals before, although import did.

A Mask word must **end** the name, as Create Material's rule has it. Read anywhere in the name, those words would turn pictures such as `rough_wood_01` into Mask. The importing page lists the words and says this.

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

**In tests**, a helper presses every enabled command in the real windows, first read-only, then not. It is used in 33 test files since the follow-up round. 29 tests of this item failed on the old source. The viewport's gizmos have a test of their own in the engine.

Search fields, preview playback and sample text stay open, because they edit nothing.

Not covered: an extension's own editor. It has to read the read-only state itself, as before.

## Checks

At `94d3af677d`:

| Check | Result |
| --- | --- |
| Unit tests of the changed files and every test that imports one, with the three that always run | 326 files, 6,780 passed, 2 skipped |
| Docs page tests, with the documentation index and its examples | 13 files, 130 passed |
| Tooling | 315 passed |
| Browser specs: as before (Tileset preview and autotiles, data assets, Data Tree entry, type editors, Tilemap, toolbar overflow, search, Code asset, plugins, breakpoints, Timeline Clip proxy, keyboard paths), and curve keys, curve touch, Simulation, content, particles | 18 files, 62 passed, 3 skipped |
| Types: assets, editor-kit, render, the player, and the editor's programs | Clean |
| ESLint on the changed files, public hygiene (tree, range and messages), docs build | Clean |

- The unit count is higher than before because the list now takes every test that imports a changed file by path, mocks included.
- **Browser version:** the project pins Chromium 1260; this machine has 1243, so the browser specs ran on that.
- **New tests' times:** this round's cases, with the older ones they extend, are 62 and take 13.2 s together. One takes more than 1.5 s and has a limit of 15 s: the Scene's component cards (2.8 s). Water (1.2 s) has the same limit.
- **Skills used:** writing-tests, wait-efficiently, editor-ui-components, shadcn.
- Not run: the unfiltered unit suite, coverage and `pnpm verify`, as asked.
