# Classes

A Class defines a kind of object: its parent class, variables, functions, events and, for actors, its components.

## Create a class

1. In the **Content Browser**, choose **New Asset > Class**.
2. Enter a **Name**.
3. Pick a **Parent Class**. Engine classes are listed first; your own classes appear under the class they inherit from, [Code](../assets/code.md) assets included: a Class that extends a Code asset inherits its functions, variables and Event Dispatchers, and **Call Parent Event** runs its lifecycle methods ([Classes in Code](code.md#extend-it-with-a-graph-class)).
4. Choose **Create**, then double-tap the new asset to open it.

## Parent classes

The **Parent Class** list shows engine classes by their display names, such as **Scene Layer Actor**. The search finds them by every word you type, in any order, and also by their class names, such as `SceneLayerActor`.

Lists of Classes show your own classes by their names. The tooltip also has the class ID where that is another text, and the search finds both. Where two classes of a list share a name, each also shows its folder, such as **Enemy (Content/Forest)**, and so does a setting that one of them was picked for.

| Parent Class | Use it for |
| --- | --- |
| **Object** | The root of every class. A class parented directly to it has no transform and is not placed in scenes; make one with [Create Object](class/create-object.md). See [Objects and lifetime](object-lifetime.md). |
| **Actor** | Objects you place in a scene or create with [Spawn Actor](class/spawn-actor.md). Actors have a transform and components. |
| **Render Target Capture** | An actor that starts with a capture component. See [Render targets](../graphics/render-targets.md). |
| **Scene Layer Actor** | Actors that live in a [Scene Layer](../scenes/scene-layers.md). |
| **Scene Layer Actor Switcher** | A Scene Layer actor that shows one of several Scene Layer actor classes at a time. |
| **Scene Streaming Actor** | An actor that streams another scene in and out. See [Scene streaming](../scenes/streaming.md). |
| Default actors, such as **2D Text Actor**, **2D Button Actor**, **Light Actor**, **Mesh Actor** or **Camera Actor** | An actor that starts with that component, whose functions, variables and events your graphs call on **Self**. There is one for every built-in actor in **Place Actors**. See [Default actors](../scenes/actors.md#default-actors). |
| **Actor Component** | Your own component. It appears under **Project** in **Add Component**, or add it with [Add Component](class/add-component.md). |
| **Game Instance** | The one object that lasts for the whole play session. See [Game Instance and Subsystems](game-instance.md). |
| **Game Subsystem**, **Scene Subsystem** | Objects the engine creates once per session or once per scene. See [Game Instance and Subsystems](game-instance.md). |
| **Function Library** | Functions that any graph can call. See [Functions](functions.md#function-libraries). |
| **Debug Command** | A console command. See [Console commands](#console-commands). |
| **Editor Utility Object**, **Editor Function Library** | Tools that run only in the editor. See [Editor Scripting](editor-scripting.md). |
| **BT Task**, **BT Decorator**, **BT Service** | Behaviour Tree nodes you script yourself. See [Behaviour Trees](../ai/behaviour-trees.md). |
| **Rich Text 2D Appear Mode**, **Rich Text 2D Letter Effect** | Your own ways for the letters of a 2D Rich Text to appear and to animate. See [2D Rich Text](../components/2d-rich-text.md#custom-appear-modes-and-effects). |
| **Rich Text 2D Decorator** | A 2D Rich Text tag of your own and the markup it turns into, such as `[player]` for the player's name. See [Custom tags](../components/2d-rich-text.md#custom-tags). |
| **Custom Easing Curve** | Your own easing curve, listed with the built-in curves. See [Custom easing curves](curves-and-ranges.md#custom-easing-curves). |

For components without any logic, a [Prefab](../assets/prefab.md) is lighter than an Actor class.

## The Class editor

| Window | Contents |
| --- | --- |
| **Event Graph** | The class's events. Each function opens in its own tab beside it, marked with the function icon. |
| **Class** | The class's **Functions**, **Variables**, **Events**, **Event Dispatchers** and **Interfaces**. Use **+** on a section to add one. Each entry shows its kind: a type color for variables (a square for a Delegate), and for functions, events, [Event Dispatchers](event-dispatchers.md) and interfaces the icon their nodes show left of the title, such as **E** for events, a gamepad for input events, a plain **ƒ** for Pure functions, a clock for functions that wait and a plug for interface implementations. In a [Scene Script or Scene Layer Script](scene-scripts.md#reach-your-actors), **Variables** ends with a collapsed **Scene Actors** folder of read-only references to the placed actors. |
| **Inspector** | Settings of the selected node or class member. |
| **Compiler Results** | Errors and warnings for this class; [Diagnostics](diagnostics.md) lists every code. |
| **Prefab** | Actor classes only: a preview of the components with gizmos. It opens in 2D or 3D as the open Scene is, or the Startup Scene while no Scene is open; the **2D** / **3D** button changes the view until you close the tab. |
| **Components** | Actor classes only: the component tree and **Add Component**. |

A new class starts with the events its parent uses most, such as [Event Begin Play](class/event-begin-play.md) and [Event Tick](class/event-tick.md) for actors. Each event gets its own row; an event you add later starts a new row below the graph.

- **Parent is an engine class** (such as Actor or Object): the starting events are greyed out. A greyed-out event does not run, so an empty **Event Tick** costs nothing each frame. Connect any wire to or from it and it becomes a normal event; it stays one if you later remove the wires.
- **Parent is another Class:** each starting event comes wired to its [Call Parent Event](class/call-parent-event.md) node, to its right, so the parent's logic still runs.

You can delete the events you do not use, even all of them. A Class without an event runs its parent's, and one that holds only variables or components works like any other.

## Select, copy and paste members

Select several entries in the **Class** window to drag, copy, duplicate or delete them together.

| Do this | Result |
| --- | --- |
| Tap or click an entry | Select only that entry. |
| <kbd>Mod</kbd>-click an entry | Add it to the selection, or remove it. |
| <kbd>Shift</kbd>-click an entry, or <kbd>Shift</kbd>+<kbd>Arrow</kbd> | Select every entry from the last one you chose without <kbd>Shift</kbd>. Section and folder rows are skipped. |
| Two-finger tap an entry | The same range select, on touch. |
| Hold or right-click an entry | Open its menu. An entry that is not selected becomes the only selection; on a selected entry the menu acts on the whole selection. |

In the menu, **Deselect** takes an entry out of a selection. After you hold an unselected entry, **Select** adds it to what was selected before, which is how you build a selection on touch. The graph follows the entry you chose last, as it does for a single entry. **Rename**, **Get**, **Set**, **Call Event** and **Bind Event** work on one entry at a time (a function that overrides a parent's or implements a Script Interface's has no **Rename**: it takes its name from there); **Copy**, **Duplicate** and **Delete** act on every selected entry; **Delete** removes them as one undoable change. While the **Class** window has focus, <kbd>Delete</kbd> or <kbd>Backspace</kbd> does the same as **Delete** in the menu; it does nothing when the menu would not offer **Delete**, such as for a component variable, or while you rename an entry.

**Delete a member that is in use.** When a node in this class, a child class or another asset uses a member you delete, a **Delete** dialog first says how many references there are and lists the assets that hold them. Choose **Delete** to go ahead or **Cancel** to keep it. Deleting removes this class's own nodes for the member: its Get and Set nodes, calls and [Create Event](class/create-event.md) nodes, and calls on Self of a Script Interface you remove; references in other assets stay and **Compiler Results** reports them. References inside a function you delete in the same action do not count. Nothing is asked when nothing uses the member. If some assets cannot be checked, the dialog asks anyway and says that references could not be checked. Every delete, asked or not, can be undone. The same check runs when you delete a component in the **Components** window, from its menu or with <kbd>Delete</kbd>.

**Drag to the graph.** Drag any selected entry onto a graph to add a node for every selected entry, stacked down from where you drop, as one undoable change. Variables ask **Get** or **Set** once for all of them (one variable dropped on an input it connects to adds its Get wired there instead; see [Get and set values](variables.md#get-and-set-values)), and [Event Dispatchers](event-dispatchers.md#add-its-nodes) ask which of their nodes to add. Entries that cannot be dropped, such as native events and Script Interfaces, are skipped and a notice names them.

**Copy and paste.** Choose **Copy** in the menu (<kbd>Mod</kbd>+<kbd>C</kbd> while the window has focus) for a selection of variables (including local and component variables), functions, events and Event Dispatchers, in any mix. **Copy** is not offered when the selection includes a Script Interface. The copy stays until you copy again, so you can paste it into any other Class, or the same one: **Paste** is in the menu of any entry, section or empty space of any **Class** window (<kbd>Mod</kbd>+<kbd>V</kbd>). A paste is one undoable change and never moves the original.

- **Variables** keep their type, default value, category and other settings.
- **Local variables** go into the function that is selected in the target **Class** window, or else the function whose tab is open. With neither, they are left out and the notice names them.
- **Component variables** add a copy of their component to the target Class, with the same type and settings and a free name such as **Mesh_1**, numbered like a duplicated variable; the pasted variable stands for the new component. The copy is attached at the top of the Components tree, or under the copy of its parent when the parent was pasted too. Components that only a Scene Layer or only a world Class can have are left out of the other kind.
- **Event Dispatchers** keep their inputs and category. A dispatcher pasted into a Function Library is left out.
- **Functions** keep their inputs, outputs, local variables, nodes and wires. A copy no longer implements a Script Interface or overrides a parent function; the original still does.
- **Events** copy only the event node, not the nodes it runs. A custom event keeps its outputs. A native event is pasted as that event when the target's own Event Graph does not have it, even if a parent Class does: it comes wired to a [Call Parent Event](class/call-parent-event.md) node when the parent is another Class, like an event you add yourself, so the parent's logic still runs. A pasted event is never greyed out. If the Event Graph has it already, the Class cannot have it (such as **Event Begin Play** in a Game Instance), it is pasted as a custom event named like any duplicate, such as **Begin Play_1**, with the native event's values as its outputs. An event that belongs to a component, such as **On Hit** on a collider, or a custom event of a component, is always pasted as a custom event that belongs to no component, even when the target Class has that component or the component is pasted along with it. It is named like any duplicate (**On Hit_1**), keeps the outputs of the original, and is not wired to Call Parent Event. An override of an inherited custom event also comes wired to Call Parent Event. A variable or event pasted into a Function Library is left out.
- **Names** that are taken get the next free `_1`, `_2`, ... suffix, as when you duplicate an asset: **Health** becomes **Health_1**, and a custom event **Open Door** becomes **Open Door_1**. This also applies to a function's local variables.
- **Inside a copied function**, a variable, function, custom event or Event Dispatcher it uses points to the copy that came in the same paste, even after a rename. Otherwise it keeps pointing to that member when the target Class (or a parent) has it, and else to the target's member with the same name and type, keeping its values and wires. A call of a [Function Library](functions.md#function-libraries) function keeps calling that library, whatever the target Class has. The match is made once, when you paste; after that the node follows that member through renames. If neither exists the node stays as it was and **Compiler Results** reports it; no member is created for it. A [Call Custom Event](class/call-custom-event.md) that calls a custom event of a component pasted in the same paste, through that component's variable, calls the pasted copy of the event on the Class itself instead: the wire into its **Target** pin is removed, and the component variable node with it when nothing else uses it.
- New event nodes are placed below the nodes already in the Event Graph, and the pasted entries become the selection.

A notice names anything a paste left out.

**Duplicate.** Choose **Duplicate** in the menu (<kbd>Mod</kbd>+<kbd>D</kbd> while the window has focus) to copy and paste the selection into the same Class in one undoable change. It is offered wherever **Copy** is, and follows the same rules, with two differences: it leaves what you copied before alone, so **Paste** still pastes that, and each copy is placed right after its original. A duplicated local variable stays in the function it belongs to, and a duplicated component variable's component stays under the same parent.

## Inheritance

A class inherits its parent's variables, functions, events, interfaces and components.

- Inherited members appear in the **Class** window with an **Inherited** badge. Double-tap one, or choose **Open Parent Class** from its context menu, to edit it in the parent.
- A child class sets its own starting values for inherited variables in **Class Defaults** ([Values per Class and per actor](variables.md#values-per-class-and-per-actor)).
- To let child classes replace a function, turn on **Overridable** for it in the parent. The child then picks it from the **Functions** **+** menu.
- When the parent is another Class, a new class's starting events, and the native events and inherited custom events you add from the **Events** **+** menu, come wired to a [Call Parent Event](class/call-parent-event.md) node so the parent's logic still runs. Delete that node to replace the parent's behaviour; choose **Add Super Node** from the event's context menu to add it again. A class whose parent is an engine class has no parent script, so it gets no Call Parent Event.
- Input events, such as [Event Input Action](class/event-input-action.md), add to the parent's instead of replacing them: on each tick the parent's input events run first, then the child's, then [Event Tick](class/event-tick.md).
- To change a class's parent, choose **Parent Class** in the **Inspector** while nothing is selected, or with **Prefab Root** selected in **Components**. A new parent keeps the class's kind, so only parents of that kind are offered: an actor class takes an actor parent, a Game Instance class a Game Instance parent, a Game Subsystem or Scene Subsystem class a parent of the same subsystem kind, and so on. To make a different kind of class, create a new one. The change is written to the class's file at once and **Undo** does not cover it; to go back, choose the old parent again. When the class uses variables, functions, events or Event Dispatchers that the new parent does not have, in its nodes, overrides or **Class Defaults**, the editor asks first and says in how many places.
- Classes can inherit up to 16 levels deep.

Use [Cast to](class/cast-to.md) to treat an object as one of its subclasses.

## Console commands

A **Debug Command** class adds a command to the Play console.

1. Create a Class with **Debug Command** as its parent. Its graph starts with [Event On Command Run](class/event-on-command-run.md).
2. Select that event and set **Command Name**, **Description**, **Category** and **Parameters** in the **Inspector**. Each parameter becomes an output pin.
3. Finish the logic with [Report Command](class/report-command.md) to send a success flag and a message back to the console.

Your commands are included in every exported game, so [Execute Console Command](class/execute-console-command.md) can run them anywhere. Names used by built-in commands are reserved. See [Console](../debugging/console.md).

A Debug Command can also be written as a [Code](code.md#debug-commands) asset: its `run` method runs the command, with the command's arguments as its parameters, and `static override debugCommand` sets its name, description and category.
