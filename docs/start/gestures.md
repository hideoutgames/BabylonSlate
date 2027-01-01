# Touch Gestures

Haptic is built for touch first: buttons, taps and gestures cover the editor, and a mouse and keyboard add right-click and shortcuts. If holds, double-taps or targets are hard to hit, adjust them in [Accessibility](../editor/settings.md#accessibility).

## Everywhere

| Gesture | Result |
| --- | --- |
| Tap | Select or activate. |
| Hold still about half a second | Open the context menu (same as right-click). Moving your finger first cancels it. Change the hold with **Hold Time** in **Engine Settings > Accessibility**. |
| Drag a window's tab | Move the window to another dock position. Holding the tab still opens its menu instead. |
| Hold a document tab, then drag sideways | Reorder document tabs. |
| Swipe the tab strip | Scroll through open documents. |
| Pinch | Zoom what is under your fingers: a viewport, graph, preview or curve plot. It never zooms the editor itself; enlarge that with **Text Size** in **Engine Settings > Accessibility**. |

Text fields keep the system's own selection, copy and paste menus. Tapping or dragging anything outside a field finishes the value you are typing in it, so it stays with the actor, tile or key you typed it for. Scrolling a window with a finger does not.

## Viewport

| Gesture | 3D | 2D |
| --- | --- | --- |
| Tap | Select an actor. | Select an actor. |
| One-finger drag | Look around from the camera position. With **Pivot Around Center** on, orbit instead. | Pan the view. |
| Hold, then drag | — | Draw a selection rectangle. |
| Hold still about a second | Open the viewport menu (**Reload Scene**, **Frame Selection**). | Open the viewport menu. |
| Pinch | Zoom toward the view centre. | Zoom around your fingers. |
| Three-finger drag | Fly: drag sideways to strafe, up and down to move forward and back. | Pan the view. |

- Hold Ctrl, Command or Shift while tapping to add to the selection.
- The text field you type in stays above the on-screen keyboard. If it cannot scroll there, the editor moves up until the keyboard closes.
- Tapping or dragging in the viewport closes the on-screen keyboard, and the shortcuts you press next act on the viewport.
- The viewport menu waits twice your **Hold Time**, so holding before a drag does not open it.
- **Drag Select** in the viewport toolbar turns the next one-finger drag into a selection rectangle, in 2D and 3D.
- Turn on **Joystick** in the viewport's settings menu or in **Engine Settings > Viewport** for an on-screen stick that moves the camera in every viewport. It shows in 2D viewports only when **Disable Joystick in 2D Views** is off in **Engine Settings > Viewport**.
- If pinching is hard for you, turn on **Viewport Zoom Buttons** in **Engine Settings > Accessibility** for **Zoom In** and **Zoom Out** buttons in the corner of viewports and asset previews.
- Double-tap an actor's icon, or the blank space beside its name, in the **Outliner** to frame it in the viewport. Double-tap the name to rename it.

## Graphs

Class, Material, Animation Graph, Behaviour Tree and Particle Graph editors share these gestures. They describe the default **Pointer** tool; **Drag Select**, **Pan** and **Cut Links** on the graph's tool rail change what a drag does ([Graph toolbar](../scripting/index.md#graph-toolbar)). With **Pan**, a one-finger drag pans wherever it starts, even on a node or a pin, and never moves a node or draws a wire; taps work as with **Pointer**.

| Gesture | Result |
| --- | --- |
| One-finger drag on empty space or a wire | Pan. With **Drag Select**, a drag on empty space draws a selection box; with **Cut Links**, it cuts every wire, pin and Reroute knot it crosses. |
| Two-finger drag | Pan, with any tool, wherever your fingers land: empty space, nodes, pins or wires. |
| Pinch | Zoom between 10% and 150% around your fingers, wherever they land. Adding the second finger cancels what the first started: a node you were dragging goes back, and a wire you were drawing disappears. |
| Double-tap empty space | Open **Add Node** at that spot. |
| Double-tap a wire | Split it with a **Reroute** knot, in graphs that have them. |
| Double-tap a node's title | Rename it in place, where the node can be renamed. |
| Tap a wire, a pin or a Reroute knot with **Cut Links** | Remove the wire, every wire on the pin, or the knot and its wires. |
| Hold empty space, then drag | Draw a selection box; with **Pan**, pan; with **Cut Links**, cut what the drag crosses. With <kbd>Shift</kbd> held, the drag draws the box at once. |
| Tap a pin, then a pin on the other side | Connect them, when **Tap to Connect Pins** is on in **Engine Settings > Accessibility**. Either side can go first; tap the first pin again, or anything else, to cancel. Panning and zooming keep it. |
| Drag from a pin | Draw a wire. Release over empty space to open Add Node and connect the new node, or close to the pin you started from to remove its wires instead; how close grows as you zoom in. With **Pan**, pan instead; with **Cut Links**, nothing. |
| Hold **Format** in the graph toolbar, or right-click it | Open **Format Whole Graph**, which lays out the whole graph whatever is selected. A tap on **Format** lays out the selection. |
| Tap empty space | Clear the selection. |
| Hold <kbd>Mod</kbd> (Command on Apple devices, Ctrl elsewhere) or <kbd>Shift</kbd> and tap a node | Add it to the selection, or take it out. |
| Hold a pin or its name, or right-click it | Open the pin menu, with the pin highlighted. Every pin has one: its header names the pin's type, then, on a pin with wires, **Break Links** removes them, plus any actions the node offers for that pin. Moving your finger before the menu opens draws a wire instead. |
| Hold a variable in the **Class** window, then drag it onto the graph | Release on empty space to choose **Get** or **Set** there; release close to an input it connects to (the input lights up and a wire follows your finger) to add its Get wired to that input. |
| Hold a node, or right-click it | Open the node menu. Nodes in Class, Material and Particle graphs list **Copy**, **Paste**, **Duplicate**, **Delete**, **Connect to…**, **Disconnect…**, **Break Links** and **Refresh Node**, and every editable graph offers **Refresh Node**; holding an unselected node selects only that node. |

Double-tapping does not zoom. Shaking a node back and forth in place while dragging breaks its links, and you can keep dragging it to connect it elsewhere; turn this off with **Shake Nodes to Disconnect** in **Engine Settings > Accessibility**. With the **Node Connection Assistant** on there, dragging a node near pins previews wires to them, even pins that already have wires, and dropping a node with execution pins on both sides onto an execution wire wires it in between. To make pins easier to hit, raise **Large Pins** there.

## Content Browser

| Gesture | Result |
| --- | --- |
| Tap a tile | Select it. |
| Tap **Select**, then tap tiles | Select several tiles; tap a selected tile to deselect it. **Select All** selects every tile in the folder. |
| Drag up or down across the grid | Scroll it. |
| Drag an asset's tile sideways onto a folder in the folder tree | Move the asset there, with the rest of the selection when it is part of one. Hold it briefly first to drag it any other way. |
| Double-tap an asset | Open it. |
| Double-tap a folder | Go into the folder. |
| Double-tap empty space | Open the **New Asset** menu. |
| Hold a tile | Open its menu. |
| Hold empty space | **New Folder**, **New Asset** and **Import**; in the folder tree, **New Folder**. |
| Hold a row in the folder tree, then drag | Move it to another folder. |
| Swipe a tree row sideways | Add it to the selection. |
| Two-finger tap a tree row | Select the range up to that row. |

The **Outliner** uses the same tree gestures, except the sideways swipe: there, dragging a row sideways takes the actor along, onto the viewport to place a copy or onto the **Timeline**. To select several rows, use **Select** in a row's menu. Drag an actor onto another actor to parent it, or onto a folder to move it there. Hold a row to select it and open its menu, which includes **Rename**; **Select** there adds the row to the selection you had before.

In the **Inspector**, hold a component card's header for **Copy**, **Paste** and **Rename**. Tapping the header still collapses the card.

In the **Class** window, tap selects one entry and a two-finger tap selects the range up to an entry. Hold an entry for its menu: **Select** adds it to the previous selection, **Deselect** removes it, and **Copy**, **Paste**, **Duplicate** and **Delete** act on the whole selection. Hold an entry, then drag it onto the graph to drop every selected entry. See [Select, copy and paste members](../scripting/classes.md#select-copy-and-paste-members).

## Sliders and curves

- Drag a slider's thumb to change the value. Swiping across the track scrolls the panel instead.
- Tap a collapsed curve or gradient to expand it, then drag keys or stops with one finger. **Add Key** and **Add Stop** add new ones.
- In a curve plot, hold empty space and choose **Add Key Here** to add a key at that time. Drag empty space to pan, pinch to zoom, and tap **Fit** to frame every key again. Dragging inside the plot never scrolls the panel.

## Tilesets and tilemaps

- **Move** is the default tool: one finger pans the view.
- In a Tileset, tap a cell to select that tile.
- In a Tilemap, pick a painting tool, then paint with one finger.
- Pinch zooms and two fingers pan with any tool. Adding a second finger stops a paint stroke.
