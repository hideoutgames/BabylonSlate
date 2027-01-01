# Pin Types

Every data pin and variable has a type. A wire connects two pins only when their types are compatible, and pins and wires are colored by type.

## Types

| Type | Holds |
| --- | --- |
| Bool | True or false. |
| Int | A whole number. |
| Float | A number with decimals. |
| String | Text. |
| Tag, TagContainer | One tag, or a set of tags. See [Tags](tags.md). |
| Enum | One member of an [Enum](structures-and-enums.md). |
| Vector2, Vector3, Vector4 | Two, three or four numbers, such as a position or direction. |
| Rotator | A rotation as pitch, yaw and roll, in degrees. |
| Quaternion | A rotation as a quaternion. |
| Color | A red, green, blue and alpha color. |
| Palette Color | One color of a [color palette](../editor/color-palettes.md) in **Project Settings**, chosen by palette and then by color. It stays linked: change that color in **Project Settings** and every Palette Color that uses it changes too. See [Palette colors](#palette-colors). |
| Transform | A location, rotation and scale. |
| Object | A live object of a chosen class, or nothing. Choose **Actor** or one of its subclasses as the class to hold an actor. Pins show the class name, such as **Actor** or **Door**. |
| Class | A class itself rather than an object, such as the class to pass to [Spawn Actor](class/spawn-actor.md). |
| Asset | An asset of one type, such as an Audio or Material asset. An asset or Class picked on a pin loads with the object that owns the graph, unless the node's own setting makes it load on demand. A pin whose value comes from a **Soft (Load on Demand)** variable or field is a dashed circle, filled inside its dashed ring once connected, and its tooltip says **Soft (Load on Demand)**; see [Soft and Hard assets](variables.md#soft-and-hard-assets). |
| Structure / Data Definition | A record of named fields. See [Structures and Enums](structures-and-enums.md) and [Data](data.md). Ranges and curves are built-in Structures; see [Curves and ranges](curves-and-ranges.md). |
| Delegate | An event or function to run on an object, such as a custom event bound to an [Event Dispatcher](event-dispatchers.md). Its **Signature** is the inputs it takes. Delegate pins are squares: dark red inside a light red border while unconnected, light red inside a dark red border once connected. Delegate is offered for variables and the inputs and outputs of functions, events, Event Dispatchers and Script Interfaces, not for Structure fields, Data Definitions, Save Games or Blackboard keys. |
| Pose, Frame | A whole Skeleton pose, or a Sprite Animation frame, passed between the nodes of an [Animation Graph](../assets/animation-graph.md)'s state graphs. A Pose pin shows a figure in a focus frame and a Frame pin a picture, both hollow until wired. Their wires are thick, and they connect only to a pin of the same type. See [Animation Graph Nodes](animation/index.md#poses). |
| Wildcard | Any value. Node reference pages call this type Any. |

A variable can also hold an **Array** or a **Map** of a type, and many nodes have array or map pins. See [Variables](variables.md).

## Conversions

- An Int connects to a Float pin directly. Going the other way needs [Float to Int](class/float-to-int.md).
- An object connects to a pin for its own class or any parent class, so every actor fits an **Actor** pin and every object fits an **Object** pin. To go the other way, use [Cast to](class/cast-to.md).
- A node with a Class picked on it, such as [Spawn Actor](class/spawn-actor.md), [Get Actor of Class](class/get-actor-of-class.md), [Get Component](class/get-component.md) or [Create Object](class/create-object.md), returns that Class, and [Create Scene Layer](class/create-scene-layer.md) returns the picked asset's Scene Layer, so their outputs need no Cast to. With the Class input connected, the output takes the Class of what is connected. [Finish Deferred Spawn Actor](class/finish-deferred-spawn-actor.md) returns the actor passed in, typed as the Class of what is connected to it.
- Class pins accept a class or any of its subclasses, but not an object.
- Asset pins need the same asset type. A Material Instance also fits a Material pin, a Render Target Texture a Texture pin and a Sprite Animation an Animation pin.
- Structure and Enum pins need exactly the same Structure or Enum.
- To show a value as text, use a To String node, such as [To String (Float)](class/to-string-float.md), or [Format String](class/format-string.md).
- A Delegate connects to a Delegate pin that takes the same inputs in the same order. An Int input still fits a Float one. A custom event with no outputs connects to any Delegate input and takes its inputs; see [Bind a custom event](event-dispatchers.md#bind-a-custom-event).

### Automatic conversions

When you connect a wire to an input of a type it does not fit, and one of the nodes below converts between them, Haptic adds that node between the two pins in one step (one **Undo** undoes it). This works whichever end you drag from. **Add Node** lists only nodes that connect directly.

| Wire | Input | Node added |
| --- | --- | --- |
| Actor | Vector3 | [Get Actor Location](class/get-actor-location.md) |
| Actor | Rotator | [Get Actor Rotation](class/get-actor-rotation.md) |
| Actor | Transform | [Get Actor Transform](class/get-actor-transform.md) |
| Actor | String | [Get Actor Name](class/get-actor-name.md) |
| Component with a transform | Vector3 | [Get Component World Location](class/get-component-world-location.md) |
| Component with a transform | Rotator | [Get Component World Rotation](class/get-component-world-rotation.md) |
| Component with a transform | Transform | [Get Component World Transform](class/get-component-world-transform.md) |
| Any component | String | [Get Display Name](class/get-display-name.md) |
| Int | String | [To String (Int)](class/to-string-int.md) |
| Float | String | [To String (Float)](class/to-string-float.md) |
| Bool | String | [To String (Bool)](class/to-string-bool.md) |
| Vector2 | String | [To String (Vector2)](class/to-string-vector2.md) |
| Vector3 | String | [To String (Vector3)](class/to-string-vector3.md) |
| Vector4 | String | [To String (Vector4)](class/to-string-vector4.md) |
| Rotator | String | [To String (Rotator)](class/to-string-rotator.md) |
| Color | String | [To String (Color)](class/to-string-color.md) |
| Tag | String | [To String (Tag)](class/to-string-tag.md), which gives the tag's path |
| Enum | String | [To String (Enum)](class/to-string-enum.md), set to that Enum |
| Vector2 | Vector3 | [Vector2 to Vector3](class/vector2-to-vector3.md), with Z 0 |
| Vector3 | Vector2 | [Vector3 to Vector2](class/vector3-to-vector2.md), which drops Z |
| Palette Color | Color | [Get Palette Color](class/get-palette-color.md), which reads the color |
| Texture | Sprite | [Convert to Sprite](class/convert-to-sprite.md) |

Other pairs are refused, for example a Float on a Bool input, a String on a number input, a Color on a Palette Color input or a Sprite on a Texture input.

## Numbers as text

To String, [Format String](class/format-string.md), [Print](class/print.md) and [Log](class/log.md) round numbers for display: whole numbers show in full, other numbers show at most 6 significant digits without trailing zeros, or round to a whole number when they have more whole digits than that (1234567.8 shows as 1234568), and anything closer to 0 than 0.000000001 shows as 0. So 0.1 + 0.2 shows as 0.3 and 89.99999999999999 as 90. The value itself is not rounded, and [Assert Equal](class/assert-equal.md) still compares exactly; when it fails, its message shows both numbers with every digit.

## Wildcards

Haptic has two kinds of wildcard pin:

- **Generic pins**, on nodes such as [Get Array Item](class/get-array-item.md), [For Each](class/for-each.md) and [Select](class/select.md), take the type of the first wire you connect. The node's other generic pins then use that type too. When the wires bring several classes, they use the one that is a parent of all the others, whichever you connected first, so an array of **Actor** also takes objects of your own actor classes. Disconnect the wires and they become generic again.
- [Make Array](class/make-array.md) and [Make Map](class/make-map.md) start generic, but keep their type once you enter values in them, even after you disconnect their wires. Connecting a wire of another type asks before it changes the type and removes values.
- **Any pins**, such as the **Value** of [Print](class/print.md), accept every type. To turn an Any value back into a typed value, use a Wildcard to node such as [Wildcard to Float](class/wildcard-to-float.md). It returns **Success** and uses **Fallback** when the value has another type. [Wildcard Type of](class/wildcard-type-of.md) and [Wildcard Is](class/wildcard-is.md) check the type first.

## Empty references

A connected reference is used as it is, even when it is empty when the node runs. It never turns into **Self**.

- A node that acts on the object it is given (its **Target**, **Actor**, **Material** or similar input) does nothing when that object is empty, and execution continues. A node that returns a value returns its default instead.
- The first time this happens the **Output Log** and the Play console show an error such as `My Hero: "Target" on Destroy Actor is empty, so the node did nothing.`, naming the class the graph belongs to as the **Content Browser** lists it, then the pin and the node. The errors listed when Play stops show it once at the node that read the empty value (for a value node such as **Get Actor Location**, that node, not the node using its output), with how many times it happened; choosing it opens the graph at that node. With **Pause on Errors**, Play pauses on it.
- A reference to an object that has been destroyed counts as empty in the same way: the node does nothing (an output reads its type's default, such as `0` or None) and the error names what it tried, such as `Tried to read "Health" of a destroyed Enemy`, `Tried to set "Health" on a destroyed Enemy` or `Tried to call "Heal" on a destroyed Enemy`. The type is the Class or Prefab name the **Content Browser** shows, or Scene or Scene Layer. The **Output Log** shows it once per node, however often it runs, and the errors listed when Play stops show it once with how many times it happened; choosing the entry opens the graph at that node. With **Pause on Errors**, Play pauses on it. Script code that reads, writes or calls a destroyed object the same way gets None or nothing back and reports the same error. [Is Valid](class/is-valid.md), [Validated Get](class/validated-get.md) and [Cast to](class/cast-to.md) treat it as not valid, and about once a second Haptic empties variables, array entries and map values that still hold it.
- A connected **Class** input that reads None as the node runs is reported the same way. A node that finds or tests by Class, such as [Get All Actors of Class](class/get-all-actors-of-class.md), [Get Component](class/get-component.md), [Class Is Child of](class/class-is-child-of.md) or [Get Assets by Class](class/get-assets-by-class.md), then returns what it returns with no Class: an empty array, an empty reference or false; [Cast to](class/cast-to.md) runs **Failed**.
- An empty **Event** on [Bind Event to Event Dispatcher](class/bind-event-to-event-dispatcher.md) or [Unbind Event From Event Dispatcher](class/unbind-event-from-event-dispatcher.md) is reported the same way.
- Inputs where an empty value is meaningful do not report it, for example the **Value** of [Set Variable](class/set-variable.md), [Is Valid](class/is-valid.md), the input of [Cast to](class/cast-to.md), the **Owner** of [Set Owner](class/set-owner.md) and the **Parent** of [Attach Actor](class/attach-actor.md).

## Reference pins

A small diamond, smaller than an execution pin, is a reference pin. It takes a variable instead of a value, so the node can change that variable:

- Connect a Get node of a writable variable: a class variable, a local variable or a function's [Pass-By-Reference](functions.md#pass-by-reference) input. A value from any other node, such as **Make Seed**, is an error in **Compiler Results**, and so is leaving the pin unconnected.
- The variable must have exactly the pin's type. [Set By-Ref Var](class/set-by-ref-var.md) takes a variable of any type.
- Examples are the **Seed** of the [Seeded Random](random-numbers.md#seeded-random-nodes) nodes, the **Target** of [Assign Tag](class/assign-tag.md), the **Target** of the value tweens such as [Tween Float](class/tween-float.md), and the **Target Array**, **Target Map** and **Target Tags** of the nodes that change an array, map or TagContainer, such as [Append Array Item](class/append-array-item.md), [Set Map Value](class/set-map-value.md) and [Add Tag](class/add-tag.md) (see [Arrays and maps](variables.md#arrays-and-maps)).
- A Get node's output turns into the same diamond while it is connected to a reference pin, because it passes its variable rather than a copy.
- When the variable belongs to another object through the Get node's **Target**, and that Target is None or destroyed as the node runs, the node does nothing and reports it as an [empty reference](#empty-references): one that only writes the variable, such as **Append Array Item**, **Assign Tag**, **Set By-Ref Var** or **Tween Float**, names its own pin and the variable; one that also reads it, such as a Seeded Random node, **Clear and Invalidate Timer by Handle** or a [Pass-By-Reference](functions.md#pass-by-reference) input of a function call, is reported by the variable's Get node.

## Inline values

An unconnected input can hold a value, edited on the node or under **Defaults** in the **Inspector**.

- Bool, Int, Float, String, vectors, Rotator, Quaternion, Color, Palette Color, Tag, TagContainer, Enum, Class and Asset inputs have inline editors. Color opens the [color picker](../editor/color-palettes.md#pick-a-color), with the project's palette colors; confirm it with **Done**. Palette Color shows a palette list and a color list of that palette only.
- An input with an inline editor always has a value: the one you set, else the pin's own default, else zero, false or empty. **Compiler Results** never reports it as not connected. The exceptions are Class and Asset inputs, which warn while nothing is selected, and the outputs of an [Interface Implementation](interfaces.md), which need a wire or a value.
- An unconnected object input shows its class in a dashed, read-only field, such as **Actor**, and must be wired; **Compiler Results** reports it as an error until it is. The exception is a pin whose field shows **Self**, such as **Target** on [Destroy Actor](class/destroy-actor.md), [Possess Camera](class/possess-camera.md) or **Actor** on [Get Component](class/get-component.md). While nothing is connected it uses the object running the graph; once you connect a reference the field disappears. Calls to a function, custom event or interface function of this graph's own class have such a **Target** pin, so you can wire in another object of the class instead.
- Build arrays with [Make Array](class/make-array.md), maps with [Make Map](class/make-map.md), structures with [Make Structure](class/make-structure.md) and transforms with [Make Transform](class/make-transform.md).

Text values are saved when you press <kbd>Enter</kbd> or leave the field; <kbd>Esc</kbd> cancels. To stop accidental edits on touch screens, turn on **Engine Settings > Graph > Read-Only Pin Defaults**. The **Inspector** stays editable.

## Palette colors

A Palette Color holds which color to use, not the color itself:

- Pick the palette first, then one of its colors. The color list shows only that palette's colors and can be searched by name.
- Picking another palette keeps a color of the same name if that palette has one; otherwise no color is picked.
- If the palette or the color is deleted from **Project Settings**, the value shows **Missing Color** and **Compiler Results** warns about it. It reads as opaque white, and [Get Palette Color](class/get-palette-color.md) returns **Is Valid** false.
- Palettes cannot change while the game runs. Play, Preview Build and exported games use the palettes as they were when the game started.
- Save Games store the Palette Color itself, so a loaded value follows later palette changes.
- Palette Color is offered for variables, the inputs and outputs of functions, events and Event Dispatchers, Structure fields, Save Game fields and Blackboard keys, not for Data Definitions.

Use the [Color Palettes nodes](class/index.md#color-palettes) to read colors by name, list palettes and compare Palette Colors.
