# Scripting

Haptic uses visual scripting: you build game logic by placing nodes in a graph and connecting their pins with wires. Gameplay logic lives in **Class** assets, whose graphs hold events, functions and variables. Materials, particle effects, animation and AI each have their own kind of graph that works the same way.

## Graph types

| Graph | Lives in | Node reference |
| --- | --- | --- |
| Class graph | [Class](../assets/class.md) assets | [Class Nodes](class/index.md) |
| Material graph | [Material](../assets/material.md) and [Material Function](../assets/material-function.md) assets | [Material Nodes](material/index.md) |
| Particle Graph | [Particle Graph](../assets/particle-graph.md) assets | [Particle Graph Nodes](particle/index.md) |
| Animation Graph | [Animation Graph](../assets/animation-graph.md) assets | [Animation Graph Nodes](animation/index.md) |
| Behaviour Tree | [Behaviour Tree](../assets/behaviour-tree.md) assets | [Behaviour Tree Nodes](behaviour-tree/index.md) |

The pages in this section cover Class graphs.

## Nodes and pins

- **Execution pins** (diamonds) set the order things happen. An event such as [Event Begin Play](class/event-begin-play.md) starts a chain; each node runs, then passes execution on through its output. The outputs of a node with execution pins are set only in the chain that runs it: another event reads them as empty, so store a value in a variable to use it in another event.
- **Data pins** (colored circles) carry values. The color shows the [pin type](pin-types.md).
- **Reference pins** (small diamonds) take a variable rather than a value, and the node can change that variable. See [Reference pins](pin-types.md#reference-pins).
- **Pure nodes** have no execution pins, such as [Add](class/add.md) or [Get Actor Location](class/get-actor-location.md). They produce a value when a connected node needs it: once for each execution node that runs, however many wires leave the pure node, and again for the next execution node. A [Random Float](class/random-float.md) wired to two inputs of one node is one number; to keep a value across several execution nodes, store it in a variable.
- **Latent nodes**, such as [Delay](class/delay.md), finish later without pausing the rest of the game. They show a clock icon.
- **Node icons:** the icon left of a node's title shows what kind of node it is: **E** for events, **ƒ** in a square for functions, a plain **ƒ** for pure nodes, a clock for latent nodes, a gamepad for input events, a plug for interface functions, a radio tower for Event Dispatcher and Call Custom Event nodes, an upward arrow for Call Parent, a fork for flow control, a looping arrow for loops and **(x)** for variables. **Add Node** shows the same icon on each row, in the node's title bar color. Material, Particle, Animation Graph and Behaviour Tree nodes have icons of their own, such as a sphere for **Material Output** and a flame for **Emitter Output**.
- **Tooltips:** hover a node's title for a second to see what it does, or a pin or its name to see the pin's type (the same text as the header of its menu) and, below it, what the pin is for. Every pin has one; a pin with no description shows only its type, and a wildcard pin the type its wires gave it. On touch, tap a node's title or a pin's name; tapping the pin itself still connects it. Class graphs and Particle Graphs describe nodes and pins where their pages do. While a Simulation runs, a pin's tooltip opens below it so it never covers the pin's value.

## Graph toolbar

Every graph has the same controls over its canvas. Hover or long-press a button to see its name.

- **Add Node** (**+**) sits alone at the top left. It opens the full **Add Node** menu over the graph area; the tabs, the **Inspector** and other panels stay in view. While the menu is open the button shows **×** (**Close Add Node**) and closes it.
- Below it, the tool rail chooses what a drag does:

  | Tool | Drag on empty canvas | Hold, then drag | Drag a node or a pin |
  | --- | --- | --- | --- |
  | **Pointer** (default) | Pans | Draws a selection box | Moves the node or draws a wire |
  | **Drag Select** | Draws a selection box | Draws a selection box | Moves the node or draws a wire |
  | **Pan** | Pans | Pans | Pans |
  | **Cut Links** | Cuts the wires it crosses | Cuts the wires it crosses | Moves the node; a pin draws no wire |

  One tool is chosen at a time. With **Pan**, every drag pans wherever it starts, on a node, a pin, a wire or a Reroute knot too, so nothing moves, connects or disconnects by accident. Clicks and taps work as in **Pointer**: they select, open menus and press buttons in nodes. With **Cut Links**, clicks and taps on wires, pins and Reroute knots remove them instead; see [Cut Links](#cut-links). In every tool, the mouse wheel and pinching zoom, and two fingers or the middle mouse button pan. The tool you pick applies to every graph until you close the editor. The rail is dimmed while the **Add Node** menu is open.
- At the top right: **Copy**, **Paste**, **Duplicate**, **Delete**, **Break Links** (removes the wires of the selected nodes) and **Format** (lays out the selected chains; hold it or right-click it for **Format Whole Graph**, see [Format](#format)). Some graphs add buttons of their own after **Format**. In a narrow graph, the buttons that do not fit move into **More** (**…**), where **Format Whole Graph** follows **Format**; **Duplicate** moves before **Delete**, and **Copy** and **Paste** are the last to move.
- At the bottom left: **Zoom In**, **Zoom Out** and **Size Graph to Fit**. **Reset Graph Zoom**, <kbd>Shift</kbd>+<kbd>0</kbd> by default, returns the graph you last tapped or focused to 100% ([Keyboard shortcuts](../start/shortcuts.md)).

In a graph of 40 or more nodes, zoomed out below about 35%, where pin names are too small to read, nodes are drawn compact: they keep their title bars, pins, wires, errors and breakpoints but leave out pin names and value fields, which come back once you zoom in past 40%. Nothing moves, and you can still connect pins. While you drag a wire, breakpoint tabs are hidden. While you zoom such a graph with the mouse wheel or by pinching, each node is drawn as a plain box in its title color; its pins, names and fields come back as soon as you stop.

A read-only graph, such as one shown while a Simulation runs, keeps only the zoom controls.

## Add a node

Open **Add Node** in any of these ways:

- Double-tap or right-click (long-press on touch) empty canvas, even while nodes are selected; the selection stays as it is. The menu opens where you tapped.
- Tap **Add Node** (**+**) in the graph toolbar. The menu fills the graph area, and the node appears in the middle of the canvas, or in the nearest free spot when something is already there.
- Drag a wire from a pin and release it on empty canvas. The wire stays in place while **Add Node** is open, and the new node connects to that pin; closing the menu removes the wire. From an output the menu opens to the right of where you release; from an input it opens to the left, so it never covers the wire.

**Search Nodes** is ready for typing as soon as the menu opens. On a touch screen with **Compact Mode** off it waits for a tap instead, so the on-screen keyboard does not cover the menu.

Type in **Search Nodes** or browse the categories. Search words can be in any order and spaces are optional, so **Int to String** finds **To String (Int)** and **BeginPlay** finds **Event Begin Play**. The best match comes first: a node's exact name, then a common name from other tools typed in full (**if** finds **Branch**, **to int** finds **Parse Int**), then names that start with your words, then other names such as **label** for **Set Text**, then descriptions. A word of three letters or fewer only matches the start of a word, so **if** does not find **Shift**. Categories are listed by their best match, and the highlighted first row is the one **Enter** adds. **Context Sensitive** is on by default. Without a dragged pin, it hides nodes that need a target object from another class. When you drag from a pin, it shows only nodes that connect to it, and a node whose **Target** you must connect (one that does not use Self when left empty) only when you drag from an object that fits that Target: dragging a Material does not offer a Cable's **Set Material**, and dragging an exec wire does not offer **Set Light Intensity**. In a graph that does not run on an actor (an Object, Game Instance, Function Library or Behaviour Tree graph), Self is not an actor, so actor nodes such as **Set Actor Location** and **Destroy Actor** need their **Target** connected there too: Context Sensitive offers them only from a dragged actor, and leaving that Target empty is an error in **Compiler Results**. Dragging from an object lists that object's own variables and functions first, then those it inherits; a reference to your own Class or one it inherits from offers its variables too. Dragging from an object or a class lists **Cast to** only for its own class, the classes it inherits from and the classes that inherit from it, never a sibling: a **2D Joystick** component offers **Cast to ActorComponent** but not **Cast to 2DMaskComponent**. **Cast to Object** is never offered, since every object already is one. Turn Context Sensitive off to see every node the graph allows; when it hides every node your search matches, the menu names the best one and offers **Turn Off Context Sensitive**. When it hides a node that matches your search better than every listed one, a line above the list names that node, with a **Turn Off** button.

When you drag from an object's output, the variables, functions and Event Dispatchers of its class and the classes it inherits from show **Class Variables**, **Class Functions** and **Class Event Dispatchers** as their category instead of **Variables**, **Functions** and **Event Dispatchers**. Dragging from a Structure shows its **Make** and **Break** nodes as **Class Variables**. With Context Sensitive off, these rows are listed in their own **Class Variables** and **Class Functions** categories, at the top of the list.

Without a dragged pin, and with Context Sensitive off, the categories start with **Suggested**: up to eight nodes you add often in this kind of graph, then the nodes most graphs use. In a Material these are nodes such as **Multiply**, **Add**, **Mix** and **Texture Sample**, and a Material's own domain nodes, such as **User Interface Input** or **Particle Color**, rank with them. Suggested nodes also stay in their own categories, and Suggested is hidden while you search.

In Material graphs, common nodes also come first when you drag from a pin: dragging a **Float** lists **Add**, **Multiply** and **Mix** before rarer nodes that happen to take a Float, and dragging a **UV** lists **Texture Sample** first. Among equally common nodes, those whose pins match the dragged type exactly come first. When search matches several nodes equally well, the ones you add most, then the common ones, come first.

In Class, Material and Particle graphs, Add Node learns from the nodes you add. Once you add the same node from the same pin on the same kind of node twice, it moves to the top of the list the next time you drag from that pin, with up to five learned nodes listed first. Adding a node from other pins of the same type teaches it too, more slowly: after three such picks it also moves up for that type. Every node you add, from a pin or not, counts toward **Suggested** and the order of equal search matches. Choices you stop making gradually lose their place. History is kept on this device only; turn **Add Node History** off in **Engine Settings > Graph** to stop learning, or use **Clear Add Node History** there to forget it.

## Connect pins

- Drag from one pin to another. With **Tap to Connect Pins** on in **Engine Settings > Accessibility**, you can also tap a pin and then a pin on the other side, starting from either one. Tap the first pin again to cancel, or tap another pin on the same side to choose it instead. Tapping anything else, dragging a node, opening a menu or pressing Esc also cancels it; you can still pan and zoom to reach the other pin.
- A dragged wire connects to a pin when you release it on the pin or close to it. Release it close to the pin you dragged from, or close to a pin it could connect to but did not, to remove every wire on the pin you dragged from instead. Farther out, releasing opens **Add Node**, and the wire shows **Tap to Cancel**. That distance is 80 pixels at the default zoom (50%); like every connection distance in a graph, it grows as you zoom in and shrinks as you zoom out, so it keeps its size compared to the nodes, down to half of it when you zoom far out.
- A data input takes one wire. Connecting a new wire replaces the old one.
- An execution output drives one wire; an execution input accepts several. Connecting a second wire from an execution output replaces the first and shows **Replaced the existing wire. Use a Sequence to run several.** To run several nodes in order, wire the output to a [Sequence](class/sequence.md).
- While you drag a wire over a pin it cannot connect to, a label gives the reason, such as **Float does not connect to Vector3**, or **Target Array changes a variable, so wire the Get of one you can set** for a [reference pin](pin-types.md#reference-pins).
- In Classes and [Scene scripts](scene-scripts.md), a wire from an actor or a component also connects to a **Vector3**, **Rotator**, **Transform** or **String** input. Over that input the wire shows **Convert to** and the input's type, such as **Convert to Vector3**, and connecting adds the node that reads the value between the two pins, wired on both sides. The new node sits level with the input, between the two nodes; when there is not enough room, the node you dragged from moves left, together with any nodes that only feed it and any nodes they would run into. When the node you dragged from is not to the left of the input's node, nothing moves and the new node goes one gap left of it, below anything in the way. An actor gets **Get Actor Location**, **Get Actor Rotation**, **Get Actor Transform** or **Get Actor Name**; a component gets **Get Component World Location**, **Get Component World Rotation**, **Get Component World Transform** or **Get Display Name**. A component without a transform of its own, such as [Movement](../components/movement.md), converts only to **String**. One undo removes the node and both wires and moves any moved nodes back.
- Most unconnected data inputs show an inline value you can edit on the node or in the **Inspector**. Object and actor inputs must be wired, unless the node's page says an unconnected one uses the actor running the graph.
- Shake a node back and forth in place while dragging it to disconnect all its wires. You can keep dragging it to connect it somewhere else.
- Drag a node with an execution input and output onto an execution wire, with both pins near the wire, to insert it there: the preview shows the two wires through the node and dims the old wire, and letting go wires it in.
- With a mouse, a pin's half of its row (its pin, name and inline value) is highlighted while the pointer is over it. Right-click a pin or its name (hold it on touch) for the pin's own menu, which every pin has, also in a read-only graph. Its header names the pin's type, such as **Float**, **Object Reference (Door)**, **Class Reference (Door)**, **Asset Reference (Texture)**, **Structure (Hit Result)**, **Enum (Team)** or **Array of Object Reference (Actor)**; a wildcard pin shows the type its wires gave it, or **Wildcard** while it has none. Below it, **Break Links** removes every wire on that pin, and some nodes add actions for the pin: **Convert Pin** changes the type of a math operand, and **Add Pin** and **Remove Pin** grow or shrink the inputs of **Make Array** and **Make Map** and the outputs of **Sequence**. In Class graphs and [Scene scripts](scene-scripts.md), **Promote to Variable** and, in a function, **Promote to Local Variable** store a data pin's value in a new variable, with its Set or Get node wired in ([Promote a pin to a variable](variables.md#promote-a-pin-to-a-variable)). In Class graphs, **Watch Pin** comes last on a pin you can watch, also while a Simulation runs: check it to watch that pin, uncheck it to stop ([Debugging](../debugging/index.md)). The pin stays highlighted while its menu is open.

Where a node can be renamed, such as a custom event or an Animation Graph state, double-click its title (double-tap on touch) to edit the name in place; press Enter to keep it or Esc to cancel.

Right-click a node (long-press on touch) for a menu with **Copy**, **Paste**, **Duplicate**, **Delete**, **Connect to…**, **Disconnect…**, **Break Links** and **Refresh Node**, plus actions such as **Rename Event** where they apply. **Connect to…** and **Disconnect…** open lists for wiring the node without dragging; see [Connect pins with the keyboard](#connect-pins-with-the-keyboard). Opening the menu on an unselected node selects only that node; opening it on a selected node keeps the whole selection. **Refresh Node** rebuilds the selected nodes from what they are now: their pins and title follow the node's current definition, the function or variable it uses and the wires around it, wires to pins that no longer exist are removed, and the canvas draws the nodes again. Values you typed into pins, pins you added and wires that still fit are kept, and a node that is already up to date is left unchanged, with nothing to undo. Use it when a node looks out of date or stuck. **Paste** and **Duplicate** add new nodes with the same values and the wires that ran between the copied nodes. The pasted nodes keep their layout and are centred where you paste:

| Paste with | Where the nodes go |
| --- | --- |
| <kbd>Mod</kbd>+<kbd>V</kbd> after using a mouse | At the mouse pointer, or the nearest point inside the graph when the pointer is outside it |
| <kbd>Mod</kbd>+<kbd>V</kbd> after using touch or a pen | The middle of the graph |
| **Paste** in a node's menu | Where you right-clicked; the middle of the graph when you long-pressed |
| **Paste** in the graph toolbar | The middle of the graph |

Pasting again in the same place moves each new copy a step down and to the right, so copies never cover each other exactly. With **Snapped Nodes** on ([Settings](../editor/settings.md)), pasted nodes move by whole grid steps, so nodes that sat on the grid stay on it. **Duplicate** places its copies next to the originals. Nodes a graph protects, such as a function's **Input** and **Output**, cannot be copied, duplicated or deleted. Events keep their one place on the graph: a copied custom event gets a new name, and an event the graph already has is left out, as described in [Copy and duplicate events](events.md#copy-and-duplicate-events). <kbd>Mod</kbd>+<kbd>A</kbd> selects every node of the graph. The same actions have keyboard shortcuts: <kbd>Mod</kbd>+<kbd>C</kbd>, <kbd>Mod</kbd>+<kbd>V</kbd>, <kbd>Mod</kbd>+<kbd>D</kbd>, <kbd>Delete</kbd> or <kbd>Backspace</kbd>, <kbd>Alt</kbd>+<kbd>L</kbd> for **Break Links** and <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>R</kbd> for **Refresh Node** ([Keyboard Shortcuts](../start/shortcuts.md)). Gestures are listed in [Touch gestures](../start/gestures.md).

### Paste into another graph

What you copied stays available while the project is open, also after you close the graph it came from. You can paste it into any graph of the same kind:

| Copied in | Paste into |
| --- | --- |
| A class, a function, an Animation Object or a [Scene script](scene-scripts.md) | Any of these |
| A [Material](../assets/material.md) or a [Material Function](../assets/material-function.md) | Either |
| A [Particle Graph](../assets/particle-graph.md) | Another Particle Graph |
| A transition rule of an [Animation Graph](../assets/animation-graph.md) | Another transition rule |
| A state's pose graph | Another state of an Animation Graph with the same dimension (2D or 3D) |
| An [extension's graph](../projects/extensions.md#graph-types) | Another graph of the same type |

Each kind keeps its own copy: copying in a Material does not replace what you copied in a class.

- A node the graph cannot use is left out with its wires, such as **Event On Hit** in a Game Instance or a node of another **Material Domain**. A notice names it: **Event On Hit isn't available in this graph.**
- In another class or Animation Graph, a node of a variable, function, custom event or Event Dispatcher follows the rule for [copied functions](classes.md#select-copy-and-paste-members): it uses the member there of the same name and type, or the custom event you pasted with it, and keeps its values and wires. A call of a Function Library function keeps calling that library. Where there is none, the node stays as it was and **Compiler Results** reports it.
- A function's [local variable](variables.md#local-variables) is only found in that function. In another one the node uses the local variable of the same name and type, if there is one.

### Connect pins with the keyboard

You can wire a graph without a pointer. <kbd>Tab</kbd> moves the focus from node to node in reading order: rows from the top, each from the left. It stops at each node and then at the fields inside it, and never at a wire; only in an Animation Graph's State Machine do transitions take the focus too. A node far from the view scrolls into it when it takes the focus. The Menu key or <kbd>Shift</kbd>+<kbd>F10</kbd> opens the focused node's menu.

**Connect to…** in that menu, or <kbd>Alt</kbd>+<kbd>K</kbd>, starts a wire from the node that has the focus (or, when no node has it, from the one selected node):

1. **Pin to Connect** lists the node's pins under **Execution**, **Outputs** and **Inputs**, each with its type and how many links it has. Use the arrow keys and press <kbd>Enter</kbd>, or type to filter the list first. A node with exactly one pin that has no link skips this list.
2. **Connect to** lists every pin in the graph that pin can connect to, grouped by node in reading order, with the node you started from last. It holds exactly the pins a dragged wire would connect to. A pin that already has a link says so, and a pin reached through an added node shows the same **Convert to** label a dragged wire shows. Type part of a node's name, a pin's name or a type to filter, then press <kbd>Enter</kbd>.

The second list always ends with **Add Node…**, also while you filter it, and is all that is left when no pin fits. It opens the **Add Node** menu for the pin, with the nodes that have a pin for it, as dropping a wire on the empty canvas does. The node you pick is placed beside the pin and connected to it in one step to undo, and takes the focus. <kbd>Esc</kbd> in that menu goes back to the list.

The wire is made as if you had dragged it, as one step to undo, and the focus returns to the node you started from. In the lists, <kbd>Esc</kbd> goes back from the second list to the first, and then closes it.

**Disconnect…** lists the node's links, each named by the node's pin and the pin at its other end, such as **Then to Delay › Exec**. <kbd>Enter</kbd> removes the highlighted link. Under **Break Links**, **All Links** removes every link of the node at once, and a pin with several links has a row for all of its own.

A message at the bottom of the graph says what was connected or removed. Nodes that share a title are told apart by a number in these lists, counted in reading order, such as **Print String (2)**. The lists also work with a mouse or on touch, from the node's menu. They are not offered in a read-only graph, or where a wire is not a link between two pins: an Animation Graph's State Machine and a Behaviour Tree.

## Reroute nodes

A **Reroute** node is a small knot that bends a wire around other nodes. Double-click a wire, or double-tap it on touch, to split it with a knot at that spot, then drag the knot where you want the wire to run. You can also add **Reroute** from **Add Node** and wire it like any node. Click or tap a knot to select it, on its pins too, unless [**Tap to Connect Pins**](../start/gestures.md) is on: then a tap on a pin picks that pin.

- A knot takes the type of the wire it carries: any data type, or execution in Class graphs. Its pins show that type's color and shape.
- Knots are available in Class, Scene, Animation Object, transition rule and state pose graphs, and in Particle Graphs. Material graphs use Named Reroutes instead ([Material](../assets/material.md#named-reroutes)).
- Knots change only how the graph looks. They cost nothing when the game runs and the debugger never stops on one; hovering a pin or wire next to one shows the value of the wire's real source.
- **Format** adds knots of its own to carry wires around nodes, and moves the knots already on a wire it lays out ([Format](#format)).

## Format

Select one or more nodes and press **Format** in the graph toolbar to lay out what they start or what feeds them. With nothing selected, **Format** lays out the whole graph. The **Format Graph** shortcut, <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>F</kbd> by default, always lays out the whole graph you last tapped or focused, whatever is selected, and keeps the selection ([Keyboard shortcuts](../start/shortcuts.md)). On touch, or without a keyboard, hold **Format** or right-click it and choose **Format Whole Graph**, which does the same; when **Format** has moved into **More**, **Format Whole Graph** is listed after it. Nodes that are not part of what it lays out stay where they are and are ignored: what it lays out may end up on top of them, and its wires never bend around them.

- An execution node formats its execution chain, with the values each node reads.
- An event wired by its **Output Delegate** into a node of that chain, such as **Bind Event to** or **Set Timer by Event**, is formatted with the chain, together with its own execution chain. It sits a column left of the node it is wired to, its chain running on to the right on a row of its own just below that node's row, so the delegate wire runs short and up into its pin. Several bound events follow in the order of the nodes they are wired to, and an event bound inside another event's chain is formatted the same way. Selecting the event itself formats only its own chain.
- A node without execution pins formats what feeds it: everything wired into it, inputs flowing in from the left, while the node stays where it is. That is how Material, Particle and pose graphs lay out from their output: select the output, or nothing. Selecting a node in the middle formats only what feeds that node, never what it feeds. Several output trees that are not connected are stacked without overlapping, in their top-to-bottom order.
- Separate trees laid out together, such as several unconnected selected chains or the whole graph, stay apart. Each keeps its place where it has room; otherwise it moves straight down, as a whole, until it is clear of the trees above it by a gap, so no tree's nodes or wires end up inside another's.

- Execution runs left to right on rows, each node level with the one before it and one column gap after it, however many values it reads. Outputs keep their order: on a **Branch**, **True** stays on the row and **False** starts the next one; on a **Sequence**, **Then 0** stays and each later output starts its own row. A node where branches join sits after all of them.
- A branch's row starts below everything between the node it branches from and the row's own nodes and values, so its execution wire drops from the branch's pin into the row in the gap after that node.
- The nodes that feed a node's inputs sit below the execution row, a column gap before that node: under the nodes before it, below whatever those nodes cover. A chain of inputs runs on left along its row, past the start of the execution row if it must. Each sits level with the pin it feeds where that spot is free; several inputs of one node stack downwards in pin order. Several nodes feeding neighbouring pins of one node, such as three **Make Int** nodes into **Item 0**, **Item 1** and **Item 2**, fan out evenly around those pins, the middle one level. A node that feeds several others is placed once, for the first of them.
- Every wire runs left to right. A wire stays direct, however long, unless a node of what Format lays out is in its way; then it takes Reroute knots: one just right of the node it leaves at the height of the pin it feeds, or a trunk under the nodes with one knot in the gap before each input it reaches. The wires of one output that need knots share one trunk, so a value read by several nodes fans out as a comb. Format picks the route with the fewest knots, then the fewest crossings. Graphs without Reroute nodes, such as Material graphs, get no knots.
- Knots already on a wire move to its new route when that route has the same shape. Otherwise Format deletes them, puts the direct wire back and adds the knots the new route needs, so knots never pile up; a wire that runs clear loses its knots.
- Format deletes Reroute knots that go nowhere, with their wires: a knot with no wire in or no wire out, and any knot left that way once its neighbour is gone. A knot that branches keeps its live branches. With a selection, only knots in what it lays out, or hanging off it through other knots, are deleted; other nodes are never deleted.
- Nodes keep some room between them: wider gaps between columns, and branch rows a little further apart than the nodes inside a row.
- The whole layout, knots added and deleted included, is one change, so one **Undo** reverts it. Pressing **Format** again with the same selection changes nothing.

## Cut Links

**Cut Links**, the last tool on the graph's tool rail, removes wires; the pointer becomes a blade. While it is chosen:

- Click or tap a wire to remove it.
- Click or tap a pin to remove every wire on it.
- Click or tap a Reroute knot to delete it with its wires.
- Drag from empty space across wires, pins and Reroute knots to cut everything the drag crosses when you release. The drag draws a dashed red line, and one **Undo** restores everything it cut.

What a click would remove turns red as you hover it, and so does everything a drag has crossed. Other nodes work as usual, so you can still select and move them, and two fingers or the middle mouse button still pan. Choose another tool to stop cutting. <kbd>Alt</kbd>+<kbd>X</kbd> switches to **Cut Links**, and pressing it again, or <kbd>Esc</kbd>, returns to the tool you used before. To return to that tool after each cut, set **Cut Links Tool** to **One Use** in **Engine Settings > Graph**.

**Engine Settings > Graph** controls **Add Node History**, **Read-Only Pin Defaults**, **Cut Links Tool** and **Graph Default Zoom**. **Engine Settings > Accessibility** controls the **Node Connection Assistant** (suggests wires when you move a node near compatible pins, including pins that already have wires, and inserts a node dropped onto an execution wire), its **Connection Distance (Pixels)** (48 by default, at the default zoom; it scales with zoom like the other connection distances), **Shake Nodes to Disconnect**, **Snapped Nodes**, and pin options such as **Large Pins** and **Pin Type Letters**; see [Accessibility](../editor/settings.md#accessibility). Turning **Add Node History** off restores the default order and stops learning without deleting what was learned; **Clear Add Node History** deletes it.

## Compile and play

A graph's problems show when it is compiled, not while you edit it. Each of these compiles:

- **Compile** in the toolbar, or <kbd>F7</kbd>: the graph you have open. It works in every graph: a class or function library, a scene's or Scene Layer's script, an Animation Graph with its rules and state graphs, a Behaviour Tree, a Material or Material Function, a Particle Graph, and an extension's graph such as a Dialogue. It is available until a compile has seen your latest edits.
- Saving, with [Compile on Save](../editor/undo-and-saving.md) on: every open graph.
- **Play**, **Simulate**, **Preview Build** and packaging a game: every open graph, and everything the game uses.

Problems then appear in **Compiler Results**, and each node with errors shows a red badge above it with its error count. A problem you fix goes at once, without another compile. One that comes back, or a new one, waits for the next compile. Opening a graph that was saved with problems shows none until you compile it, unless Play has already listed them: then its nodes show them as it opens.

Point at the red badge, or tap it, to read the node's errors without leaving the graph. It lists the first six and says how many more there are; tap the badge again, or anywhere else, to close the list.

Tap a result to jump to the node. The result stays selected, with its details below the list, until you select something else; tap it again at any time to jump back to the node. Double-tap a result to open the Event Graph or function that holds the node, even when another window covers it. Right-click or hold a result for **Open**, **Copy Error** (or **Copy Warning**) and **Copy Details**.

1. Tap **Compile** in the toolbar, or press <kbd>F7</kbd>. **Compiler Results** lists the errors and warnings of the graph you have open, and **Compilation Error** appears next to the button while it has errors; tap it to show them.
2. Press Play. Play compiles the graphs the game uses: the scene it starts in, the Game Instance, the Game and Scene Subsystems, and every class they use, and checks the Animation Graphs (the Animation Object, every rule and state graph, and the variables) and Behaviour Trees they use as their editors do. Other classes are not checked.
3. If any of those graphs has errors, the **Compile Errors** dialog lists them (a wire to a pin its node no longer has, `ref.missing_pin`, stays in **Compiler Results** and does not stop Play), including errors in the Game Instance, a subsystem or a function library. Each row shows the message, then the error's code and where it is, such as `Hero › Print String` (the class and the node). Tap a row to open the class or Animation Graph at the node, or choose **Play Anyway**. A Simulation does not start with compile errors: **Simulation Could Not Start** lists them the same way, without **Play Anyway**. Packaging and a Preview Build make the game with most of these errors and list each one as a warning ([Publishing](../publishing/index.md#package-the-game) says which errors stop them).

Warnings never block Play. A loop that never ends, in a graph or a [Code](code.md) asset, stops Play and reports **Infinite loop detected** at its node or line ([Runaway loops](../debugging/index.md#runaway-loops)).

Play also lists the warnings of every class it compiled and every Animation Graph it checked in the **Compiler Results** of the document you played from, grouped by asset. Tap one to see its details; double-tap it, or choose **Open** from its menu, to open that asset at the node. Each open document keeps its results while you work in another, so you can go through them one by one; the next Play or Compile replaces them. A problem you fix in a class, a Code asset, an Animation Graph or a Behaviour Tree, such as a required input you set, also leaves the results you played from; the problems that remain stay until the next Play.

A red number on **Play**, and **Errors** in the status bar, count the errors of every open document, each once. Point at either to see which assets they are in; press the number in the status bar to open the first one, starting with the document you are in. Classes, Code, Scenes, Behaviour Trees, Animation Graphs, Materials and Particle Systems all count. A graph counts once a compile has found its errors, and an asset you have not opened only after Play has reported it. A document is checked again while you are in it, so an error that a change elsewhere fixed goes when you return to its tab, or at the next compile. The number does not stop you from playing.

To see a class run, start a Simulation with the class open: the nodes that run light up for the object you pick, and pins show their last values ([Watch a graph run](../debugging/index.md#watch-a-graph-run)). Behaviour Trees and Animation Graphs can be watched the same way.

Results you may meet while wiring:

| Result | Meaning |
| --- | --- |
| **"…" on … is not connected, so the node does nothing** | Warning. An input has no wire, or a Class or asset input has nothing chosen, and the node can still run: it does nothing, finds or plays nothing, or reads None or an empty value, as the message says. A Class or asset cleared to nothing counts as not chosen. Inputs with an inline value never raise it. |
| **"…" on … has no Class chosen, so the node cannot spawn anything** | Error. The node cannot run without the input: a spawn or create node has no Class to make, an input that changes the variable wired to it has no variable, an Interface function's Output has no value for its callers, a Class's required property is empty, or the node would fail. Wire or set the input. |
| **"…" of … is a …, which does not connect to "…" (…) on …** | Error. The wire carries a type the input cannot take, such as a Vector2 into a Vector3 input. Use a conversion node or wire a value of the input's type. |
| **… has no Input Action chosen, so it never runs** | Warning. An Event Input Action or Event Input Axis runs only for the Input it names. Choose one, or wire an Input Binding into it. |
| **Event … appears more than once in this graph** | Error. An event can be on the graph once, so it would run twice. Keep one and use a [Sequence](class/sequence.md) to run several things. |
| **Input "…" reads from …, which never runs** | Warning. A node with execution pins only runs when an execution wire reaches it, so the value you read from it is always empty. Wire the node into the chain before the node that reads it. |
| **Input "…" reads from …, which runs from … but not from …** | Warning. A node with execution pins sets its outputs only in the event that runs it, so a node run by another event reads an empty value. Read the output in the same event, or store it in a variable and read the variable in the other event. |

## Node states

Every node in a Class graph, its functions and Scene scripts included, has a state:

| State | What it does |
| --- | --- |
| **Enabled** | The node runs. |
| **Disabled** | The node never runs. It is dimmed and shows a grey **Disabled** band. |
| **Development Only** | The node runs in the editor and in builds with **Project Settings > Export > Bundle Debugger** on, and is left out of other exported games. It shows a yellow striped band. |

[Print](class/print.md), [Print String](class/print-string.md), the Assert nodes and the Draw Debug nodes are **Development Only** by default; every other node is **Enabled**. Function Input and Output nodes and Reroute knots have no state.

To change a state:

- Right-click or long-press a node and choose **Disable Node** (**Enable Node** when it is disabled) or **Development Only**. On a node that is part of a selection, the item changes every selected node.
- Select nodes and press <kbd>Alt</kbd>+<kbd>D</kbd> to disable or enable them, or <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>D</kbd> to toggle **Development Only** ([Keyboard shortcuts](../start/shortcuts.md#editing)).
- Pick **Enabled**, **Disabled** or **Development Only** in **Node State** in the **Inspector**, for one node or a selection.

A disabled node, or a Development Only node left out of an exported game, is skipped as if it were not there:

- Execution passes straight through it to the node wired to its output. A node with one output that runs at once and one that waits runs both, **Out** first: a [Tween](class/index.md#tween) with **Completed** and a [Move to](class/move-to.md) with **On Finished**. A [Play Slot Animation](class/play-slot-animation.md) runs **On Blend Out** and then **On Completed**.
- A skipped node waits for nothing. A loop that waits only there, such as a wire back behind a [Delay](class/delay.md), then never ends: **Compiler Results** warns of it, and for a Development Only node, which the exported game alone leaves out, it says so. The game ends with the **Infinite loop detected** error when it reaches such a loop, unless [Infinite Loop Detection](../debugging/index.md#runaway-loops) is off.
- Each value output gives the value wired into the input of the same name and type, or else into its only input of that type. Otherwise it gives the type's default, such as 0, false or an empty string.

A new class whose parent is an engine class, such as Actor, starts with greyed-out events, such as **Event Begin Play** and **Event Tick**, which do not run. They have no band. Connect any wire to or from one and it becomes a normal event, and stays one if you remove the wires again ([The Class editor](classes.md#the-class-editor)).

## In this section

- [Classes](classes.md)
- [Variables](variables.md)
- [Functions](functions.md)
- [Events](events.md)
- [Pin Types](pin-types.md)
- [Script Interfaces](interfaces.md)
- [Structures and Enums](structures-and-enums.md)
- [Tags](tags.md)
- [Data Definitions and Data Trees](data.md)
- [Save Games](save-games.md)
- [Game Instance and Subsystems](game-instance.md)
- [Scene Scripts](scene-scripts.md)
- [Editor Scripting](editor-scripting.md)
- [Engine Functions](engine-functions.md)
- [Scripts in TypeScript](typescript.md)
- [Diagnostics](diagnostics.md)
