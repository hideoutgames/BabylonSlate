# The Editor at a Glance

A quick tour of the editor window: the toolbar, document tabs, the Content Browser and the panels around a scene.

## Toolbar

The toolbar runs along the top of the window, with the document tabs below it.

| Area | Controls |
| --- | --- |
| Left | **Save All** (a dot means something is unsaved), **Undo** and **Redo**. A Class adds **Compile**; a Material adds **Render**; a scene adds the scene mode picker (**Design**, **Landscape**, **Foliage**, **Script**, **Timeline**). |
| Centre | **Play** (it reads **Preview** or **Simulate** for those Play Modes) and the **Debug** menu with Play options. While a Simulation runs, **Simulate** becomes a red **Stop** with **Pause**, a **Game** / **Edit** input toggle and **Return to Scene** beside it, plus a **Debug Instance** picker while a Class, Behaviour Tree or Animation Graph is open ([Simulate controls](../debugging/index.md#simulate-controls)). A red number on **Play** counts the [errors in your open documents](../scripting/index.md#compile-and-play). |
| Right | **Windows**, **Focus**, **Search Project** and **Settings** (**Project Settings**, **Engine Settings**, **Packaging**, **Project Browser** to close the project, and **Documentation**). |

### Narrow windows

When the window is too narrow for the whole toolbar, the least important controls move into the **More Actions** menu (the ⋮ button before the right-hand controls). They keep their names, shortcuts and disabled state, and return as soon as there is room again. **Save All**, **Play** or **Simulate**, the Simulation controls (**Pause**, **Stop**, **Game** / **Edit**) and the **Debug** menu never move.

## Document tabs

Every asset you open becomes a document tab.

- The **Content Browser** tab is always first and cannot be closed.
- The open scene sits next to it. Only one scene is open at a time; opening another scene replaces it and asks you to save first if needed.
- Other documents scroll to the right. Hold a tab, then drag it to reorder.
- The **Open Documents** menu at the end of the strip lists every tab and has **Close** for the active document and **Close All Tabs**.
- A text property opened in its own tab (see [Long text and code](#long-text-and-code)) is a tab too. It is never saved with the project's layout and stays open until you close it.

## Content Browser

The Content Browser shows your project's folders on the left and the assets in the selected folder on the right. Double-tap an asset to open it. See [Content Browser](../editor/content-browser.md).

## Scene panels

A scene opens with these windows:

| Window | Use |
| --- | --- |
| Viewport | The 3D or 2D view of the scene. Select, move and frame actors here. |
| Outliner | Every actor in the scene, in folders and parent–child order. |
| Assets | The Models, Actor Classes and Prefabs you can [drag into the scene](../scenes/actors.md#place-from-the-assets-window), below the **Outliner**. |
| Inspector | Settings for the selected actor and its components. With nothing selected, the Scene's own. |
| Output Log | Messages from the editor and from Play. **Clear** empties it. |
| Compiler Results | Errors and warnings from [compiling](../scripting/index.md#compile-and-play) graphs. While there are none it shows only its tab; new ones open it, in front of a window that covers it, after you finish a drag that is under way. When the last one is fixed it closes again, unless you have used the window in the meantime. |

The arrow at the end of the **Output Log** and **Compiler Results** tabs collapses and opens their window. Tapping one of the tabs opens it too. The arrow is there while another window sits above or below to take the room; docked beside the graph at full height, or floating, the window stays open. A window you opened this way, or have pressed, scrolled or resized since it opened by itself, stays open until you collapse it, and so does one that already listed problems when its tab opened. A **Compiler Results** you collapse stays collapsed, whatever you compile, save or play, until you open it: with the arrow, its tab, **Compilation Error** beside **Compile**, or **Errors** in the status bar. When a window opens beside or under a graph, the graph moves just enough to keep the selected node in view.

Tap a result in **Compiler Results** to select its node or actor, and double-tap it to open the graph or viewport that shows it, framed on the problem. A result Play reported for another class opens that class. Right-click or hold a result for **Open**, **Copy Error** (or **Copy Warning**) and **Copy Details**.

### When Play cannot start

Play needs every asset and class the game loads at the start. When one does not exist, is saved in a format Haptic cannot read, or cannot be read, Play does not start:

- The **Play Could Not Start** dialog (**Simulation Could Not Start** for a Simulation) lists each problem. Each row names the asset and the actor, component and setting that use it, such as `2D Rich Text on "Dialogue" in Scene Layer "HUD" uses an asset that does not exist: … (Text).` Tap a row to open that Scene, Scene Layer or class with the actor or component selected.
- **Compiler Results** lists the same problems; double-tap one to go to it the same way.
- The **Output Log** shows each problem in full.

When a project setting names the missing asset, such as **Startup Scene** or **Game Instance**, the row names the setting in **Project Settings** instead. When a missing class belongs to an [extension](../projects/extensions.md) that is off, the row names the extension. Fix the reference, remove it, or turn the extension on, and press Play again. Other preparation failures show in the **Output Log**, or in a **Play Failed** dialog when no Output Log is open. When the cause lies in your project, the dialog links to it: choose a link to open the asset, at the node or line that failed.

Play, Simulate and Preview Build also say why they did not start where you pressed them, as well as in the **Output Log**:

- While another operation holds the documents read-only, such as a Pull, **Play Could Not Start** (or **Simulation Could Not Start**, or **Preview Build Failed**) says so. Press the button again once it finishes.
- **Simulate** needs a world Scene open with its **Scene Viewport**: **Simulation Could Not Start** says to open one.
- A Simulation with compile errors shows **Simulation Could Not Start** with the errors, each opening its class at the node. Fix them and press **Simulate** again; only Play offers **Play Anyway**.

Other asset editors have their own windows, such as **Preview** and **Inspector** for a Texture. See [Scenes](../scenes/index.md) and [Actors](../scenes/actors.md).

The **Inspector** remembers how far you scrolled for each thing it shows, such as each actor, component, Class member or graph node. Select something else and come back, or switch tabs and return, and it opens where you left it; something you have not looked at yet starts at the top. Each tab's Inspector remembers on its own, for as long as the editor is open; nothing is saved with the project.

Number fields show their unit after the value, such as **45°**, **120 ms** or **50%**. You can type the unit or leave it out. Drag a field's handle to change the value, or type a sum such as `90+45`. While you drag, round values such as 0.1, 0.25, 1, 10 and 100 hold for a moment, so they are easy to land on; keep dragging to move past them. **Number Snap Strength** in **Engine Settings > Accessibility** sets how long they hold, or turns this off.

With several items selected, such as nodes or components, the **Inspector** shows only the properties they all have, and a field whose values differ shows **Mixed Values**. A value you set applies to every item, as one undo step. In a number field, a plain number sets them all, while a sum that starts from **Mixed Values**, such as `Mixed Values+4` or `Mixed Values*2`, changes each item from its own value; dragging the handle does the same.

Right-click or hold a property, or its name, in any **Inspector** for **Copy** and **Paste**. **Copy** keeps the value for the rest of the session and also puts it on the clipboard as text. **Paste** is available only where the copied value fits:

- The same kind of property: a number, a vector with the same axes, a color, an on/off value, text, or an option the list has.
- A number and a slider take each other's value, kept within the property's range. A color and a color with alpha take each other's color; the alpha stays.
- An asset of a type the property takes. An empty asset property knows its types in component and node settings; elsewhere it takes only an asset of the type it already holds.

**Copy** is unavailable when a property shows **Mixed Values**, and **Paste** in read-only Inspectors such as Play's. While you are typing in a text field, right-click shows the usual text menu instead.

Right-click or hold a component card's header for **Copy** and **Paste** of the whole component, and **Rename** where the card can be renamed. Paste takes only a copy of the same kind of component and keeps the component's name, place and links to other objects; see [Actors](../scenes/actors.md#add-components).

### Long text and code

Multi-line properties, such as a text component's **Text**, a Math Expression's **Formula**, a **Function Body** or a plugin's **Description**, are edited right in the **Inspector**. The field keeps a fixed height and scrolls when the text is longer. Your change applies when you leave the field, and **Save All** includes text you are still typing.

To edit with more room, tap the button next to the property name (**Open … in Tab**). The text opens full size in a new document tab named after the property and its asset, such as **Formula: Player**. A **Function Body** and a [2D Rich Text](../components/2d-rich-text.md) **Text** open in the code editor, which suggests code names or tags at the cursor as you type; on a touch screen a row of keys above the keyboard adds **Complete** and the symbols they need. Changes apply when you leave the editor or switch tabs, and the **Inspector** shows them. Closing the tab returns to the asset. The tab stays open until you close it or open another project: selecting something else, switching tabs or closing the asset's tab leaves it open and editing the same property. If its asset's tab is closed, your next change opens the asset again behind the text tab, unsaved, so **Save All** and the close prompts include it. Closing an asset's tab first applies text you are still typing in its text tabs. If the property no longer exists, for example because you deleted its node or component, the tab says **The source of this text no longer exists.** and keeps the text read-only so you can still copy it; undo the deletion and you can edit it again. A Scene's text can be changed only while the Scene is open, since opening a closed one would replace the open Scene.

## Windows and Focus

- **Windows** lists the windows the active document can show. Tick or untick one to show or hide it.
- **Focus** (<kbd>Mod</kbd>+<kbd>Shift</kbd>+<kbd>F</kbd>) hides every window except the main one, such as the viewport or the graph, and the tab in front of it, such as a function's graph or the Prefab. Choose it again to restore the layout.

Drag a window's tab to dock it somewhere else. See [Windows and Layout](../editor/index.md).

## Status bar

The bar at the bottom shows the save state (for example **All Changes Saved** or **2 Unsaved Documents**), the number of errors in your open documents and, at the right, the project's name. Point at the errors to see where they are, or press them to open the first one. Phones do not show this bar.

## On a phone

Phones and narrow windows use a compact layout:

- The Content Browser button and an **Open Documents** menu replace the tab strip.
- **More Tools** (the ⋯ button) holds the Debug menu, Windows, Search Project and Settings.
- Each document shows one window at a time. Pick another with the window picker at the bottom.
