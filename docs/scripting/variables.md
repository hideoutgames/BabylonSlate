# Variables

Variables store values on each object of a class, such as health, a score or a target actor.

## Add a variable

1. In the **Class** window, tap **+** next to **Variables**.
2. Pick a type. Searching the list also finds every Class by its name, and picking one adds an Object variable of that Class. The new variable is called **NewVariable**; type a name and press <kbd>Enter</kbd>.
3. Select the variable to edit its settings in the **Inspector**.

## Settings

| Setting | Description |
| --- | --- |
| Name | The name shown on its nodes. Renaming updates every Get and Set node that uses it, in this class, its child classes and other classes. A variable named like a setting of the object itself, such as **visible** or **name** on an actor, is still a value of its own: setting it does not hide or rename the actor. |
| Category | Groups variables into folders in the **Class** window. Separate subfolders with a vertical bar, for example `Combat\|AI`. |
| Expose on Spawn | Variables of Actor, Scene Layer Actor and plain Object Classes only (not a function's local variables, and not shown for a Game Instance, a subsystem or a Scene's or Scene Layer's script): [Spawn Actor](class/spawn-actor.md), [Spawn Actor Deferred](class/spawn-actor-deferred.md) and [Create Object](class/create-object.md) show an input for the variable when this Class, or a Class that inherits from it, is picked on them. The value is set before the actor's **Event Begin Play** or the object's **Event On Init** runs. Off by default. |
| Type | The kind of value. See [Pin Types](pin-types.md). |
| Container | **Single** (one value), **Array** (an ordered list) or **Map** (values looked up by key). |
| Key Type | Maps only: the type of the keys. |
| Class Type | Object and Class variables: the class they accept. Subclasses are accepted too. Choose **Actor** to hold any actor. |
| Asset Type | Asset variables: the kind of asset, such as Audio or Material. |
| Enum Type, Record Type | Enum and structure variables: the [Enum, Structure](structures-and-enums.md) or [Data Definition](data.md) to use. |
| Unit | Int, Float and Vector variables: shows a unit after the value in number fields, such as 90° for **Degrees** or 16 px for **Pixels**. The value itself is unchanged. The default value, array and map items, and the value input of Set nodes show it. |
| Loading | Asset and Class variables: **Hard (Load With Owner)**, the default, loads with the object; **Soft (Load on Demand)** loads on first use or through the load nodes. See [Soft and Hard assets](#soft-and-hard-assets). |
| Default | The starting value. Arrays use **Add Item** and maps use **Add Entry**. A map keeps one value per key: a key another entry has is not taken, and its row says so. A Transform has **Location**, **Rotation** (in degrees) and **Scale**. Object variables start empty. A Class variable starts with its **Class Type**; pick any class below it, or **None**. A Palette Color picks a palette, then one of its colors (see [Palette colors](pin-types.md#palette-colors)). |

Changing the type or container resets the default.

## Values per Class and per actor

A variable's **Default** is where its value starts. A child class can give an inherited variable its own starting value: with nothing selected in the **Class** window, the **Inspector** lists the inherited variables under **Class Defaults**. A placed actor, and a component of a Class of yours, can hold its own value too: the **Inspector** lists every variable of its class under the actor or the component, and keeps a value only where it differs from the class's (**Reset** returns to it, or, for a component that came from a Prefab or a parent class, to the value set there). An actor uses its own value first, then its class's **Class Defaults**, then the nearest parent's, then the **Default**.

These lists show each variable by its type:

- A single value has the same rows as a variable's **Default**. A Structure shows a row for each field that holds one value; its Array and Map fields are not listed.
- An Array or Map is edited item by item with **Add Item** or **Add Entry**, and a map refuses a repeated key as the **Default** does. Changing one item keeps the whole list as the actor's own, so later changes to the class's **Default** no longer reach it. **Reset** returns to the class's list.
- An Object variable is listed for a placed actor and its components when its class is **Object**, **Actor** or a class below Actor. Pick one of the scene's actors, or **None**. The value is that actor when the scene starts. Deleting the actor empties the value.

Object variables under **Class Defaults** or of any other class, such as a component's, and Delegate and Wildcard variables are not listed, nor are arrays and maps of them.

These values stay with the variable when you rename it, as do a [Scene Layer Actor Switcher](../scenes/scene-layers.md#scene-layer-actor-switcher) entry's starting values and the [Timeline](../scenes/timeline.md) tracks that animate it. When you delete a variable, the **Delete** dialog counts the values placed actors, child classes and Switcher entries hold for it and the tracks that animate it. A value whose variable is gone is kept and shows as **Unknown Variable** in the **Inspector**: choose **Remove Value** to clear it. A value that no longer fits its variable's type (after you change the type) is flagged in red, and the game uses the default instead. **Compiler Results** lists both as warnings, for the open Scene and when you Play; select one to open the actor.

## Get and set values

- Drag a variable from the **Class** window onto the graph, then choose **Get** or **Set** in the menu that opens where you let go. Single Object variables also offer **Validated Get**.
- Drag a variable close to an input it can connect to, and the input lights up, a wire runs to it from your finger or pointer, and the label reads **Get** and the variable's name, such as **Get Speed**. Let go there to add the Get node to the left of the input, already wired to it, with no Get or Set choice; an input that already has a wire gets the new one instead. Undo removes the node and its wire together. The distance is the one a dragged wire snaps over: 96 pixels at the default zoom, growing as you zoom in and shrinking as you zoom out. It works for one variable at a time, including inherited, local and component variables; read-only graphs, such as one shown during a Simulation, never snap. To drop several at once, select them first: your choice applies to each one that can take it ([Select, copy and paste members](classes.md#select-copy-and-paste-members)).
- Or open the variable's context menu and choose **Get** or **Set**. The node appears in the middle of the graph view, in the nearest free spot, as **Add Node** places one.
- **Add Node** lists a Get and Set entry for each variable of this class and its parents.

Deleting a variable removes its Get and Set nodes from this class. If any node uses it, here or in another asset, including a [Spawn Actor](class/spawn-actor.md) or [Create Object](class/create-object.md) node that sets it, you are asked to confirm first ([Delete a member that is in use](classes.md#select-copy-and-paste-members)).

| Node | What it does |
| --- | --- |
| [Get Variable](class/get-variable.md) | Returns the current value. It appears as a compact pill named after the variable. |
| [Set Variable](class/set-variable.md) | Writes a new value and passes it on through its output. |
| [Validated Get](class/validated-get.md) | Continues through **Is Valid** or **Not Valid**, depending on whether the variable holds an object. |

To read or write a variable on another object, drag from a pin that holds that object and pick the Get or Set entry. The node gets a **Target** pin.

Use [Is Valid](class/is-valid.md) or **Validated Get** before using an Object or Actor variable that may be empty.

## Promote a pin to a variable

Right-click a data pin on the graph (hold it on touch) and choose **Promote to Variable** to store or supply its value with a new variable of the pin's type.

- On an output, the new variable gets a **Set** node to the right of the pin's node, wired to the pin. When that node has one execution output with no wire yet, the Set is wired to it too, so it runs next.
- On an input with no wire, the new variable gets a **Get** node to the left of the pin's node, wired into the pin. A value typed into the input becomes the variable's default when the variable can store it as it is, such as a number, text or a vector; otherwise the variable starts from its type's default.
- The variable is named after the pin, such as **Return Value**, with `_1`, `_2`, … added when the name is taken. It keeps the pin's full type: an Array stays an Array, and an Object Reference keeps its class. The new variable is selected, so you can rename it in the **Class** window or change it in the **Inspector**.
- In a function, **Promote to Local Variable** makes a [local variable](#local-variables) of that function instead. A function library has no class variables, so its functions offer only this one.
- The items are missing on execution pins, inputs that already have a wire, pins whose type no variable can hold (such as a wildcard pin without a type yet), in read-only graphs and in Animation Graphs.

One undo removes the variable, its node and its wires together.

## Soft and Hard assets

An asset the object loads with it is ready the moment a script uses it. Asset and Class references are **Hard (Load With Owner)** unless you choose otherwise, so they load with the object:

- Assets placed on its components.
- Asset and Class variables, structure fields and Data Definition fields, unless set to **Soft (Load on Demand)**. A value inside a structure, array or map follows the field or variable that declares it.
- Every asset and Class picked on a node's pin, including those inside a structure, array or map value on the pin, even when a wire now feeds the pin. Two nodes let you choose: [Spawn Actor](class/spawn-actor.md) with **Preload Class** off makes its picked Class **Soft (Load on Demand)**, and [Change Scene](class/change-scene.md) with **Preload Scene** off its picked Scene.
- In a [Behaviour Tree](../ai/behaviour-trees.md), the assets its tasks play, every asset and Class a **Set Blackboard** or **Compare Blackboard Value** node names, and the default values of its Blackboard.

Choose **Soft (Load on Demand)** for an asset or Class that the object rarely needs, or that is large and used only sometimes, such as a boss's Class or a cutscene's audio. A Soft reference is in the game, but it loads when something needs it or when you load it with [Load Asset (Async)](class/load-asset-async.md). To keep a picked asset Soft, put it in a Soft variable and wire the variable to the pin.

On the graph, a Soft variable's pins, and the pins of a Soft structure field on [Make](class/make-structure.md) and [Break](class/break-structure.md), are drawn as a dashed circle, and their tooltip says **Soft (Load on Demand)** under the type. A Soft variable in the **Class** window has the same dashed mark. Array and Map pins keep their usual icon and say it in the tooltip only.

When a script gives a component an asset that has not loaded, such as a Material on a [Post-Processing Panel](../components/post-processing-panel.md) or a Mesh, Sprite or Texture on any component:

- The component keeps showing its current asset while the new one loads, then switches to it. A frame or more can pass.
- Reading the variable back returns the asset you set at once, as for any other Set Variable.
- If you set it again before the load finishes, the latest value wins.
- If the actor is destroyed first, nothing changes. If the asset fails to load, or the game does not include it, the component keeps its current asset and an error names the asset.
- The first time a node does this for a Soft asset, a warning in the **Output Log** names the asset and the component. Set the variable or field to **Hard (Load With Owner)**, or load the asset first with [Load Asset (Async)](class/load-asset-async.md), to have it ready at once.

[Spawn Decal](class/spawn-decal.md) and [Spawn Particles at Location](class/spawn-particles-at-location.md) wait the same way, and [Play Slot Animation](class/play-slot-animation.md) starts its play once its Animation has loaded. A Save Game saves the asset the component shows.

## Arrays and maps

Work with containers through the **Array** and **Map** nodes, such as [Get Array Item](class/get-array-item.md), [Get Map Value](class/get-map-value.md) and [For Each](class/for-each.md). [Make Array](class/make-array.md) and [Make Map](class/make-map.md) build one from wired values.

### Reading and changing

Nodes that read a container are pure: [Get Array Item](class/get-array-item.md), [Get Array Length](class/get-array-length.md), [Has Array Item](class/has-array-item.md), [Find Array Item](class/find-array-item.md), [Slice Array](class/slice-array.md), [Get Map Value](class/get-map-value.md), [Has Map Key](class/has-map-key.md), [Get Map Keys](class/get-map-keys.md), [Join](class/join.md) and the others that return a value. They never change what you wire in.

Nodes that change a container run from an execution pin and change the variable wired to their **Target Array**, **Target Map** or **Target Tags**:

- Arrays: [Append Array Item](class/append-array-item.md), [Append Array](class/append-array.md), [Add Unique Array Item](class/add-unique-array-item.md), [Insert Array Item](class/insert-array-item.md), [Set Array Item](class/set-array-item.md), [Remove Array Item](class/remove-array-item.md), [Remove Array Item at](class/remove-array-item-at.md), [Swap Array Items](class/swap-array-items.md), [Resize Array](class/resize-array.md), [Sort Array](class/sort-array.md), [Reverse Array](class/reverse-array.md), [Clear Array](class/clear-array.md), [Shuffle Array](class/shuffle-array.md) and [Seeded Shuffle Array](class/seeded-shuffle-array.md).
- Maps: [Set Map Value](class/set-map-value.md), [Remove Map Key](class/remove-map-key.md) and [Clear Map](class/clear-map.md).
- TagContainers: [Add Tag](class/add-tag.md), [Remove Tag](class/remove-tag.md) and [Clear TagContainer](class/clear-tagcontainer.md).

To add an item to an **Inventory** array, drag **Inventory** onto the graph as a Get node, wire its output into **Target Array** on **Append Array Item**, and run **Append Array Item** from an event. Every later read of **Inventory** sees the new item. There is no result to store back.

The Target is a [reference pin](pin-types.md#reference-pins). It takes the Get node of:

- a variable of this Class or a parent Class;
- a variable of another object, through the Get node's **Target** (for example an actor from [Get All Actors of Class](class/get-all-actors-of-class.md));
- a local variable;
- a function's [Pass-By-Reference](functions.md#pass-by-reference) input, which changes the caller's variable.

Anything else is an error in **Compiler Results**, because there would be no variable to change: an array that a node returns, such as **Make Array** or **Slice Array**, a Structure's field from **Break Structure**, a value read out of a Map or array, a Get-only variable, or nothing at all.

A node changes nothing, and its outputs read their defaults, when the object holding the variable has been destroyed or is None. The **Output Log** also shows an error the first time, such as `My Hero: "Target Array" on Append Array Item is the variable "Loot" of a Target that is None, so the node did nothing.` or, for a destroyed object, `Tried to set "Loot" on a destroyed Chest, so nothing happened.`, and the errors listed when Play stops count each time at that node, as for any [empty reference](pin-types.md#empty-references). A node that only reads the variable, such as [Get Array Length](class/get-array-length.md), reads an empty array or map, and the Get node reports its empty **Target**.

### Copied by value

Arrays, maps and TagContainers are copied by value. Setting a variable from another one, storing one in a Structure, passing one to a function or an Event Dispatcher, or saving one in a Save Game or Blackboard gives the receiver its own copy, so changing one never changes the other. A [Pass-By-Reference](functions.md#pass-by-reference) function input is the exception: the function changes the caller's variable itself.

For example, with **Items** holding `a, b`:

1. **Set Backup** from **Get Items**: **Backup** holds `a, b`.
2. **Append Array Item** with **Get Items** as Target Array and `c` as Item: **Items** holds `a, b, c`, **Backup** still holds `a, b`.
3. **Remove Array Item at** with **Get Backup** and index 0: **Backup** holds `b`, **Items** still holds `a, b, c`.

Each object starts with its own copy of a variable's default, so changing one actor's array leaves every other actor of the Class alone.

### Loops over a container you change

[For Each](class/for-each.md) and [For Each Map](class/for-each-map.md) visit the items the container held when the loop started. Items you add, remove or change inside the loop body do not change which items the loop visits, and the variable keeps every change. For example, a For Each over **Items** (`a, b, c`) whose body appends `added` visits `a`, `b` and `c` once each, and **Items** ends with three more items.

### Save Game fields and Blackboard values

A Save Game field or a Blackboard value is not a variable, so a node that changes a container cannot take it as its Target. Read it into a variable, change the variable, then write it back: wire [Get Save Field](class/get-save-field.md) (or [Get Blackboard](class/get-blackboard.md) in a Behaviour Tree node) into **Set** of a variable, run the array, map or tag nodes on that variable, then wire the variable's Get node into [Set Save Field](class/set-save-field.md) (or [Set Blackboard](class/set-blackboard.md)).

## Component variables

In an actor class, every component also appears in the **Class** window as a Get-only variable in the **Components** folder. Select it to change its **Category** in the **Inspector**; clear the field to show it without a folder. Drag it onto the graph, then drag from its pin to reach that component's settings and functions. See also [Get Component](class/get-component.md).

Copying a component variable and pasting it into a Class adds a copy of that component to it; see [Select, copy and paste members](classes.md#select-copy-and-paste-members).

## Local variables

A local variable exists only inside one function and starts from its default each time the function runs.

1. Open the function's tab. The **Class** window shows a **Local Variables** section.
2. Tap **+** next to **Local Variables** and pick a type.

Local variables appear in **Add Node** only while their function is open.

Each local variable in a function needs its own name. Two names count as the same when they match after every character other than an unaccented letter, a digit, `_` or `$` becomes `_`, and a name starting with a digit gets `_` in front. So **Move Speed** and **Move_Speed** clash, as do **Größe** and **Grüße**, **1Speed** and **_1Speed**, and two names of the same length written only in non-Latin letters. Validation reports the second name.

To reuse one, select it, choose **Copy**, then choose **Paste** with the target function selected or open. See [Select, copy and paste members](classes.md#select-copy-and-paste-members).
