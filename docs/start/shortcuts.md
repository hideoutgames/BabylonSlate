# Keyboard Shortcuts

With a keyboard attached, editor commands have shortcuts. You can change any of them.

<kbd>Mod</kbd> is Command on Apple devices, including an iPad with a keyboard, and Ctrl elsewhere. <kbd>Alt</kbd> is Option on Apple keyboards. Menus and tooltips show each command's current shortcut. A shortcut on <kbd>Space</kbd> or <kbd>Enter</kbd> does nothing while a button, checkbox or other control has keyboard focus: the key presses that control instead.

## Default shortcuts

### General

| Command | Shortcut |
| --- | --- |
| Save All | <kbd>Mod</kbd>+<kbd>S</kbd> |
| Undo | <kbd>Mod</kbd>+<kbd>Z</kbd> |
| Redo | <kbd>Mod</kbd>+<kbd>Shift</kbd>+<kbd>Z</kbd> or <kbd>Mod</kbd>+<kbd>Y</kbd> |
| Search Project | <kbd>Mod</kbd>+<kbd>K</kbd> |
| Toggle Focus | <kbd>Mod</kbd>+<kbd>Shift</kbd>+<kbd>F</kbd> |
| Reset Layout | None; assign one in **Keybinds** |
| Project Settings | <kbd>Mod</kbd>+<kbd>Shift</kbd>+<kbd>,</kbd> |
| Engine Settings | <kbd>Mod</kbd>+<kbd>,</kbd> |
| Packaging | <kbd>Mod</kbd>+<kbd>Shift</kbd>+<kbd>B</kbd> |
| Project Browser | <kbd>Mod</kbd>+<kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>B</kbd> |
| Content Browser | <kbd>Alt</kbd>+<kbd>B</kbd> |

**Project Browser** closes the project and returns to the Project Browser, the screen Haptic shows when no project is open.

### Documents

| Command | Shortcut |
| --- | --- |
| Close Document | <kbd>Alt</kbd>+<kbd>W</kbd> |
| Close All Tabs | <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>W</kbd> |
| Next Document | <kbd>Alt</kbd>+<kbd>Page Down</kbd> |
| Previous Document | <kbd>Alt</kbd>+<kbd>Page Up</kbd> |

### Play

| Command | Shortcut |
| --- | --- |
| Play | <kbd>Alt</kbd>+<kbd>P</kbd> |
| Compile | <kbd>F7</kbd> |
| Toggle Breakpoint | <kbd>F9</kbd> |
| Enable or Disable Breakpoint | <kbd>Mod</kbd>+<kbd>F9</kbd> |
| Edit Breakpoint | <kbd>Shift</kbd>+<kbd>F9</kbd> |

The breakpoint shortcuts act on every selected node in a graph. **Edit Breakpoint** needs exactly one selected node with a breakpoint.

While the game runs in the editor, these keys also work. They cannot be rebound:

| Command | Shortcut |
| --- | --- |
| Stop Play or Simulation | <kbd>Esc</kbd> |
| Switch a Simulation from **Game** to **Edit** | <kbd>Tab</kbd>, while the game has the keyboard |

<kbd>Esc</kbd> first closes an open menu, dialog or the console, and stays with a text field you are typing in; the next press stops. See [Stop with Esc](../debugging/index.md#stop-with-esc). On a touch device, use **Stop** in the toolbar over the game, or a double tap on the game while [that toolbar is hidden](../debugging/index.md#hide-the-toolbar).

### Viewport

| Command | Shortcut |
| --- | --- |
| Select Tool | <kbd>Q</kbd> |
| Move Tool | <kbd>1</kbd> |
| Rotate Tool | <kbd>2</kbd> |
| Scale Tool | <kbd>3</kbd> |
| Cycle Transform Tool | <kbd>Space</kbd> |
| Frame Selection (every selected actor together) | <kbd>F</kbd> |
| Toggle Snap Grid | <kbd>G</kbd> |
| Toggle Grid | <kbd>Shift</kbd>+<kbd>G</kbd> |
| Toggle Collisions | <kbd>Alt</kbd>+<kbd>C</kbd> |
| Toggle Outlines | <kbd>Alt</kbd>+<kbd>O</kbd> |
| Toggle Navmesh | <kbd>Shift</kbd>+<kbd>N</kbd> |
| Toggle Game Camera | <kbd>Shift</kbd>+<kbd>C</kbd> |
| Toggle Drag Select | <kbd>B</kbd> |
| Switch 2D / 3D | <kbd>Alt</kbd>+<kbd>V</kbd> |
| Drop Selection | <kbd>End</kbd> |
| Reset Editor Camera | None; assign one in **Keybinds** |
| Design Mode | <kbd>Shift</kbd>+<kbd>1</kbd> |
| Landscape Mode | <kbd>Shift</kbd>+<kbd>2</kbd> |
| Foliage Mode | <kbd>Shift</kbd>+<kbd>3</kbd> |
| Script Mode | <kbd>Shift</kbd>+<kbd>4</kbd> |
| Timeline Mode | <kbd>Shift</kbd>+<kbd>5</kbd> |

The mode shortcuts switch the active Scene between its Design, Landscape, Foliage, Script and [Timeline](../scenes/timeline.md) modes, as the Scene Mode menu in the toolbar does; a Scene Layer has only Design, Script and Timeline. They do nothing during Play.

<kbd>W</kbd>, <kbd>A</kbd>, <kbd>S</kbd> and <kbd>D</kbd> fly the camera in 3D and pan it in 2D. They are not editor commands and cannot be rebound.

### Editing

| Command | Shortcut |
| --- | --- |
| Cut | <kbd>Mod</kbd>+<kbd>X</kbd> |
| Copy | <kbd>Mod</kbd>+<kbd>C</kbd> |
| Paste | <kbd>Mod</kbd>+<kbd>V</kbd> |
| Select All | <kbd>Mod</kbd>+<kbd>A</kbd> |
| Duplicate | <kbd>Mod</kbd>+<kbd>D</kbd> |
| Rename | <kbd>F2</kbd> |
| Delete | <kbd>Delete</kbd> or <kbd>Backspace</kbd> |
| Break Links | <kbd>Alt</kbd>+<kbd>L</kbd> |
| Connect to | <kbd>Alt</kbd>+<kbd>K</kbd> |
| Refresh Node | <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>R</kbd> |
| Cut Links | <kbd>Alt</kbd>+<kbd>X</kbd> |
| Add Super Node | <kbd>Alt</kbd>+<kbd>S</kbd> |
| Disable or Enable Node | <kbd>Alt</kbd>+<kbd>D</kbd> |
| Toggle Development Only | <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>D</kbd> |
| Format Graph | <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>F</kbd> |
| Reset Graph Zoom | <kbd>Shift</kbd>+<kbd>0</kbd> |
| Search Panel | <kbd>Mod</kbd>+<kbd>F</kbd> |
| New Folder | <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>N</kbd> |
| Place Actors | <kbd>Alt</kbd>+<kbd>A</kbd> |

Select All, Duplicate, Rename, Delete, Search Panel and New Folder act on the panel that has keyboard focus, the **Outliner** or the **Content Browser**. Select All selects every actor the **Outliner** lists, only the matches while you search it, and every asset and folder the **Content Browser** grid shows. In the folder tree, Duplicate and Delete also act on the folder that is open when nothing is selected. Copy, Paste, Duplicate and Delete also act on the selected actors when a Scene's viewport has focus, such as after you pick an actor in it ([Actors](../scenes/actors.md)). Place Actors needs the Outliner to have focus. Copy and Paste copy actors when the Outliner or the viewport has focus, and copy Class members when the **Class** window has focus; Delete there deletes the selected members, as the entry menu's **Delete** does ([Select, copy and paste members](../scripting/classes.md#select-copy-and-paste-members)). Duplicate also works in the **Class** window, the **Components** window of a Class or Prefab, a Data Tree's **Tree**, and the **Members** or **Methods** of an Enum, Structure or Script Interface. In a graph, Select All selects every node, also in a read-only graph, Copy, Paste, Duplicate and Delete act on the selected nodes, and Format Graph lays out the whole graph whatever is selected ([Format](../scripting/index.md#format)). Add Super Node adds the [Call Parent Event](../scripting/class/call-parent-event.md) node of the one selected event in a Class's Event Graph, when the event can have one and does not have it yet; otherwise the key does nothing. Disable or Enable Node and Toggle Development Only change the state of every selected node in a Class graph, including function graphs and Scene scripts ([Node states](../scripting/index.md#node-states)). Reset Graph Zoom returns the graph to 100%, also in a read-only graph ([Graph toolbar](../scripting/index.md#graph-toolbar)); see [When shortcuts work](#when-shortcuts-work). Connect to opens the list of pins for the graph node that has the keyboard focus, or for the one selected node ([Connect pins with the keyboard](../scripting/index.md#connect-pins-with-the-keyboard)).

When a Tilemap's **Paint** window has focus, Select All and Paste switch to its **Select** tool, and Cut, Copy and Delete act on the tiles it selected ([Select and move tiles](../assets/tilemap.md#select-and-move-tiles)). There, the arrow keys also move the selected tiles, holding one down included, and <kbd>Enter</kbd> and <kbd>Esc</kbd> place or cancel a paste; these keys cannot be rebound.

### Timeline

| Command | Shortcut |
| --- | --- |
| Set Key | <kbd>K</kbd> |
| Previous Key | <kbd>[</kbd> |
| Next Key | <kbd>]</kbd> |
| Add Selected Actors | <kbd>Shift</kbd>+<kbd>A</kbd> |

Duplicate and Delete also act on the selected row in the lists of [Enum](../assets/enum.md) members, [Structure](../assets/structure.md) fields, [Script Interface](../assets/script-interface.md) methods and [Data Tree](../assets/data-tree.md) entries while the list has keyboard focus. Delete asks first when the row is in use, as its trash button does.

Set Key, Previous Key and Next Key act in the [Timeline](../scenes/timeline.md#keys) window when it has keyboard focus; Cut, Copy, Paste, Duplicate and Delete there act on keys. Add Selected Actors adds the actors selected in the viewport or **Outliner** to the clip while the **Timeline** window is shown.

### Content Browser

| Command | Shortcut |
| --- | --- |
| New Asset | <kbd>Alt</kbd>+<kbd>N</kbd> |
| Import Assets | <kbd>Alt</kbd>+<kbd>I</kbd> |
| Show References | <kbd>Alt</kbd>+<kbd>R</kbd> |

These work while the **Content Browser** is the tab in front. Show References acts on the selected asset.

### Material

| Command | Shortcut |
| --- | --- |
| Preview Node | <kbd>P</kbd> |

Preview Node acts in a Material's **Graph** when it has keyboard focus (tap or click a node first) and exactly one node is selected; with several nodes selected it does nothing. It previews the node's first output, or stops previewing when that node is already previewed, or when the output node is selected while another node is ([Preview a node](../assets/material.md#preview-a-node)).

### Tilemap Paint

| Command | Shortcut |
| --- | --- |
| Move Tool | <kbd>M</kbd> |
| Select Tool | <kbd>S</kbd> |
| Brush Tool | <kbd>B</kbd> |
| Eraser Tool | <kbd>E</kbd> |
| Rect Tool | <kbd>R</kbd> |
| Bucket Tool | <kbd>G</kbd> |
| Stamp Tool | <kbd>T</kbd> |
| Picker Tool | <kbd>I</kbd> |

These pick a tool in a Tilemap's [Paint](../assets/tilemap.md#editor) window while it has keyboard focus: tap or click the map first. They never act anywhere else, so <kbd>G</kbd> still toggles the snap grid in a Scene viewport and <kbd>S</kbd> still moves its camera.

### Code Editor

| Command | Shortcut |
| --- | --- |
| Show Completions | <kbd>Ctrl</kbd>+<kbd>Space</kbd> |
| Accept Completion | <kbd>Enter</kbd> |
| Dismiss Completion | <kbd>Esc</kbd> |

These act in a code editor, such as an [Execute Script](../scripting/typescript.md) body, a Custom GLSL function or a [2D Rich Text](../components/2d-rich-text.md) text opened in its own tab, while it has keyboard focus. <kbd>Ctrl</kbd> here is the Control key on every keyboard, Apple keyboards included. Accept Completion and Dismiss Completion act only while the list of suggestions is open; otherwise <kbd>Enter</kbd> starts a new line as usual. The arrow keys and <kbd>Page Up</kbd> / <kbd>Page Down</kbd> move through the list and cannot be rebound. A two-step shortcut does nothing in a code editor.

### Help

| Command | Shortcut |
| --- | --- |
| Open Documentation | <kbd>Alt</kbd>+click |
| Open Documentation for Selection | <kbd>F1</kbd> |

Open Documentation is a click shortcut: hold the keys and click a node, component, asset, Inspector row, window tab or settings heading to open its page in a **Documentation** tab. Open Documentation for Selection opens the page of the first selected node in a graph, or of the row under the pointer or highlighted in **Add Node**. Adding <kbd>Shift</kbd> to either opens another tab. See [Documentation in the Editor](../editor/documentation.md).

## When shortcuts work

- Shortcuts are off while Play runs and while a dialog is open. <kbd>Esc</kbd> still stops Play.
- In a text field, only Save All, Search Project, Engine Settings and Search Panel work, in every text field including a rename, a graph node's default value and a **Math Expression** formula; other keys, the Tilemap Paint tool keys included, type as usual. Save All saves what you are typing in the field.
- In a tree with keyboard focus, such as the **Outliner**, the arrow keys, <kbd>Home</kbd>, <kbd>End</kbd>, <kbd>Enter</kbd> and <kbd>Space</kbd> move through and use its rows, so <kbd>End</kbd> goes to the last row. Click the viewport first for Drop Selection, or use **Drop** in its toolbar.
- In an open menu, a list or a dropdown (such as a toolbar's view mode), keys without <kbd>Ctrl</kbd> or <kbd>Cmd</kbd> move through its items as usual; shortcuts with <kbd>Ctrl</kbd> or <kbd>Cmd</kbd>, such as Save All, still work.
- Holding a key repeats only Undo and Redo, and the arrow keys in Tilemap **Paint**.
- Commands whose button is hidden or unavailable do nothing.
- In a graph, Copy, Paste, Duplicate, Delete, Format Graph and Reset Graph Zoom act on the graph you last tapped or focused, and your shortcuts for them apply. Delete removes the selected nodes and wires. Paste places the nodes at the mouse pointer, or in the middle of the graph after you last used touch or a pen ([Scripting](../scripting/index.md#connect-pins)). Duplicate copies and pastes the selected nodes in one step without changing what Copy last stored, and keeps the browser's bookmark shortcut from opening. Pasted events stay unique: custom events are renamed and an event the graph already has is left out ([Copy and duplicate events](../scripting/events.md#copy-and-duplicate-events)). Protected nodes stay, and a graph that hides **Copy** and **Paste** in its toolbar has no shortcut for them. Keys typed in a text field, a menu or a dialog work as usual.

## Change a shortcut

1. Open **Engine Settings > Keybinds**. Commands are grouped as in the tables above.
2. Select the shortcut next to a command, then press the new keys. For a two-step shortcut, press the second keys straight after the first. For a click shortcut such as Open Documentation, hold the keys and click anywhere. <kbd>Esc</kbd> cancels, so it cannot be chosen as a new shortcut: use **Reset to Default** to give it back to Dismiss Completion.
3. Use **Unassign** to remove a shortcut, or **Reset to Default**, shown beside a shortcut you changed, to restore it. **Reset All** restores every shortcut.

If a shortcut is already in use where the command works, or is the first step of another command's two-step shortcut, the row warns "Also used by" and names the other command. Tilemap Paint commands share keys with Viewport, Timeline and Content Browser commands without a warning, since those never work in a Tilemap. Code Editor commands share keys without a warning with every command except the General and Editing ones, since only those can work while you type in a code editor. Viewport commands also warn when you choose W, A, S or D. Searching Engine Settings finds commands by name.

Shortcuts are stored with Engine Settings on this device, not in the project.
