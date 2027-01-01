# Windows and Layout

The editor shows each open asset as a document tab, and each document arranges its own windows, such as a viewport, an Outliner and an Inspector. You can rearrange, hide and focus those windows, and Haptic remembers the layout per document.

## Documents and tabs

- Double-tap an asset tile in the **Content Browser** grid to open it as a document. If it is already open, its tab comes forward. In the folder tree beside the grid, double-tapping a name renames it instead.
- The **Content Browser** tab is always first and cannot be closed.
- One scene is open at a time. Its tab sits next to the Content Browser; opening another scene replaces it.
- A tab shows the asset's name exactly as you named it and as the Content Browser shows it, after its type icon, such as `main` for the scene `main` (see [Asset names](content-browser.md#asset-names)). Hover over a tab to see its full name and type, such as **main (Scene)**. A very long name is cut short with **…**; the tabs scroll sideways when they don't all fit.
- A **\*** right after the name, such as `main*`, means the document has unsaved changes.
- When the project uses [source control](../projects/source-control.md#working-with-locks), a lock after the name shows that the asset is locked: a lock for your own lock, a red lock with a person for someone else's, which means you can't save it. Hover over it to see who holds it (**Locked by You** or **Locked by** and their name). It updates as soon as a lock is taken or released.
- Hold a tab, then drag it sideways to reorder. The **Open Documents** menu at the end of the strip lists every tab, with the same name, **\*** and lock, and can close one or all of them. In the phone layout, the document button at the top shows the active document the same way.
- <kbd>Alt</kbd>+<kbd>Page Down</kbd> and <kbd>Alt</kbd>+<kbd>Page Up</kbd> move between documents; <kbd>Alt</kbd>+<kbd>W</kbd> closes the active one.

Closing a document with unsaved changes asks whether to save. When you reopen the project, your tabs come back. If a tab's asset can no longer be read, selecting the tab shows **Could Not Open Asset** with the reason, or **Scene Loading Failed** for a scene.

## Arrange windows

- Drag a window's tab to dock it beside, above or below another window, or into another window's tab group. With a finger, drag at once: holding the tab still opens its menu.
- Drag the divider between windows to resize them. A window keeps a minimum width and height, so no divider, window size or saved arrangement squeezes it too small to use.
- When a window closes or is hidden, the window that shared its divider takes its space; every other window keeps its size.
- Each document keeps its own arrangement.

## The Windows menu

**Windows** in the toolbar lists the windows the active document can show. Tick a window to show it, untick it to hide it. A window you show again returns to where it was: beside the window that took its space, on the same side, and it takes that space back, so every other window keeps its size. This holds after you reopen the project. If the window beside it is hidden too, it returns where a new document places it. The last visible window cannot be hidden.

**Reset Layout**, at the bottom of the menu, puts the active document's windows back where a new document of its kind has them, including windows you hid. In a scene it resets the layout of the mode you are in. It changes only the arrangement, never the document. You can give it a shortcut in **Engine Settings > Keybinds**.

Windows is unavailable for documents that have a single fixed view, including the Content Browser.

## Focus

**Focus** (<kbd>Mod</kbd>+<kbd>Shift</kbd>+<kbd>F</kbd>) hides every window except the document's main one, such as the viewport, graph or preview, so it can use the whole space. A tab in front of the main window stays too, such as a class's **Prefab**, and so do the open function and state graphs beside a graph, so you keep working on the tab you were on. Choose **Focus** again to bring the other windows back; the windows that stayed open are not reloaded, so the viewport keeps its Scene and a running Simulation continues.

To keep more windows visible in Focus, open **Engine Settings > Focus**. It lists each editor; add the windows that should stay.

Focus is not available in the phone layout.

## Narrow toolbars

The toolbar measures the room it has. When it cannot show everything, controls move into the **More Actions** menu (the ⋮ button), in this order: **Focus**, **Windows**, **Search Project**, **Settings**, **Undo** and **Redo**, **Return to Scene**, the scene mode picker, **Debug Instance**, what a [breakpoint](../debugging/index.md#breakpoints) or an error stopped in, **Step Back** and **Step Forward**, the compilation error indicator, then **Compile** or **Render** and [Restart Tools](../scripting/editor-scripting.md#create-an-editor-utility-object). **Save All**, **Play** or **Simulate**, the Simulation's **Pause**, **Stop** and **Game** / **Edit** input toggle, **Next Frame** while it is paused, and the **Debug** menu always stay. Menu entries keep their shortcuts and disabled state, and the controls come back when the window widens.

## Phone layout

On phones, and in narrow windows, the editor switches to a compact layout:

- Each document shows one window at a time. Pick another with the window picker at the bottom of the screen.
- Windows cannot be dragged, and Focus is not available.
- The Content Browser button and the **Open Documents** menu replace the tab strip.
- **More Tools** (the ⋯ button) holds the Debug menu, Windows, Search Project and Settings.
- The toolbar's **More Actions** menu (the ⋮ button) appears when a running Simulation, or Play stopped at a [breakpoint](../debugging/index.md#breakpoints) or an error, leaves too little room, and holds the controls that no longer fit.

Widening the window, for example leaving Split View on iPad, returns to the full layout.

## In this section

- [Content Browser](content-browser.md)
- [Importing Assets](importing.md)
- [Global Search](search.md)
- [Undo and Saving](undo-and-saving.md)
- [Settings](settings.md)
- [Color Palettes](color-palettes.md)
- [Documentation in the Editor](documentation.md)
