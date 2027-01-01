# Structures and Enums

A Structure groups related values into one record, such as a weapon's name, damage and range. An Enum is a fixed list of named options, such as Idle, Walking and Running.

## Create an Enum

1. In the **Content Browser**, choose **New Asset > Scripting > Enum**.
2. Open it. In **Members**, tap **Add Member** (**+**) for each option.
3. Select a member to edit its **Name** and **Value** (a whole number) in the **Inspector**. Use the arrows to reorder members. **Duplicate Member** (<kbd>Mod</kbd>+<kbd>D</kbd>) adds a copy of the selected member right after it, named like **Idle_1** and with the next free value.

## Use an Enum in graphs

Choose **Enum** as a variable or pin type, then pick the Enum under **Enum Type**. For each Enum, **Add Node** lists:

| Node | What it does |
| --- | --- |
| **Make** *Name* | Returns one member, chosen on the node. See [Make Enum](class/make-enum.md). |
| **Equal** *Name*, **Not Equal** *Name* | Compares two values. See [Equal Enum](class/equal-enum.md) and [Not Equal Enum](class/not-equal-enum.md). |
| *Name* **to String** | Returns the member's name as text. See [To String (Enum)](class/to-string-enum.md). |
| **Switch on** *Name* | Runs one execution output per member, plus **Default**. See [Switch on Enum](class/switch-on-enum.md). |
| **Select** *Name* | Returns the value wired to the matching member. See [Select](class/select.md). |
| *Name* **to Int**, **Int to** *Name*, **String to** *Name* | Converts between a member and its **Value** or its name. See [Enum to Int](class/enum-to-int.md), [Int to Enum](class/int-to-enum.md) and [String to Enum](class/string-to-enum.md). |
| **Get** *Name* **Count**, **For Each** *Name* | Counts the members, or runs a loop over them in order. See [Get Enum Count](class/get-enum-count.md) and [For Each Enum](class/for-each-enum.md). |

Drag from an Enum pin to see these nodes first. When you remove a member, Switch and Select nodes lose that member's pin and its wires. A member is in use when a Make node, a wired Switch or Select pin or a pin default holds it, or a stored value does: a variable, field or key default (an [Animation Graph variable](../assets/animation-graph.md#enum-variables)'s too), a Class Default, a value set on a placed actor or component or on an Actor Switcher entry, a Timeline key or event-track value, a Behaviour Tree value or a Data Tree entry, including inside a Structure value at any depth (for example one entry of an Array of Structures whose field is the Enum). Every asset in the project that can hold a value of the Enum is checked, saved or open. If it is in use, a **Delete** dialog first lists the assets that use it, with how many times; choose **Delete** or **Cancel**. Nothing is asked when nothing uses it.

When you delete a member that stored values use, those values (and **Make** nodes, pin defaults, Class Defaults, Timeline keys, Behaviour Tree values and Save Game defaults) are set to the first member left, in every asset that uses the Enum, saved or open; the dialog names that member. The wires on that member's Switch and Select pins go too. Those assets and the Enum are saved at once ([Undo a delete](#undo-a-delete)). A Map entry whose key is the deleted member keeps that key when its Map already has the first member as a key, so no entry is lost; the dialog says how many. When you delete the last member, values are left as they are.

Members read everywhere exactly as you typed them: in lists, in Data Tree cells and on the pins of **Switch** and **Select**.

Every value you store names its member, not the member's name, so renaming a member changes nothing else: stored values, **Make** nodes, pin defaults, Switch and Select pins and their wires, and saved games keep meaning the same member, and Undo in the Enum tab undoes the rename alone. Your game always sees the member's current name: Log, **To String**, comparisons and Code read names.

A value whose member was deleted outside the **Delete** dialog (for example in another copy of the project) is kept: its list shows **Missing Member**, the row says the Enum no longer has that member (in a Data Tree, a warning on the entry), and a warning names where it is, the Enum and the member the game uses instead, the Enum's first member, until you choose another member. **Compiler Results** shows the warning for the open Class, Animation Graph, Scene, Scene Layer or Timeline Clip, including its Class Defaults, Timeline keys and Actor Switcher values. **Play** and **Export** show it for every document the game includes: graphs, Scenes and Scene Layers, Timeline Clips, Data assets, Structures, Blackboards, Behaviour Trees, Animation Graphs and the Save Game.

An Enum value is always one of its members, never empty. An Enum input on a node, an Enum input of a function and an Enum variable start as the Enum's first member until you choose another, and they run with that member.

## Create a Structure

1. In the **Content Browser**, choose **New Asset > Scripting > Structure**.
2. Open it. In **Members**, tap **Add Field** (**+**) for each value. **Duplicate Field** (<kbd>Mod</kbd>+<kbd>D</kbd>) adds a copy of the selected field, with its type, default and unit, right after it, named like **Damage_1**.
3. Select a field to set its **Name**, **Type** and default value in the **Inspector**. A field can itself be an Enum, a Structure or a Data Definition. Int, Float and Vector fields also take a **Unit** (for example **Pixels**), shown after the value wherever the field is edited; the value is unchanged.

## Use a Structure in graphs

Choose **Structure / Data Definition** as a variable or pin type, then pick the Structure under **Record Type**. For each Structure, **Add Node** lists:

- **Make** *Name*, with one input per field. See [Make Structure](class/make-structure.md).
- **Break** *Name*, with one output per field.
- **Set** *Name* **Members**, which returns a copy of a value with the fields you give replaced. See [Set Structure Members](class/set-structure-members.md).

To sort or search an Array of a Structure by one of its fields, use [Sort Array by Field](class/sort-array-by-field.md) and [Find Array Item by Field](class/find-array-item-by-field.md): connect the Array and pick the field on the node.

A Structure variable's default is edited field by field in the **Inspector**.

Every value you store remembers each field itself, not its name, so renaming a field changes nothing else: wires to its pin on Make, Break and Set Members nodes, typed values on those nodes, the field picked on Sort Array by Field and Find Array Item by Field nodes, defaults, values set on placed actors and components, Data Tree entries, Blackboard and Save Game defaults, and saved games keep their values for it. Your game always sees the current field names: in Code a Structure value is a plain object keyed by field name, and Log and the debugger show names.

A field is in use when a Make, Break or Set Members node wires it, a Make or Set Members node or pin default sets its value, a Sort Array by Field or Find Array Item by Field node picks it, or a stored Structure value sets it (a default, a value set on a placed actor or component, a Data Tree entry), including one held inside another Structure or in an Array or Map. If it is in use, a **Delete** dialog first lists the assets that use it, with how many times; choose **Delete** or **Cancel**. Nothing is asked when nothing uses it. When you delete a field that is in use, every stored value of the Structure loses that field and every Make, Break and Set Members node the wire on its pin, in every asset that uses the Structure, saved or open. Those assets and the Structure are saved at once ([Undo a delete](#undo-a-delete)).

When you change a field's type, a stored value that the new type cannot hold (such as text in a field that is now an Int) is kept, reported in **Compiler Results**, and read by the game as the field's default until you set it again. A stored value for a field deleted outside the **Delete** dialog (for example in another copy of the project) is also kept and reported, and the game never sees it: Play, exported games and values your scripts hand to the game, such as a Utility graph's Data Tree entries, leave it out. **Keep Simulation Changes** keeps it too.

**Duplicate** gives the copy of a Structure its own fields: values of the copy and of the original never mix.

## Missing values

When a graph reads a value that is not there, an Enum reads as its first member and a Structure as a new value, with each field at its default. That is what these give:

- [Get Array Item](class/get-array-item.md) with an index outside the array, [Get First Array Item](class/get-first-array-item.md) and [Get Last Array Item](class/get-last-array-item.md) of an empty array, and [Get Map Value](class/get-map-value.md) with a key the map lacks.
- [Find Array Item by Field](class/find-array-item-by-field.md) when no item matches, and the items [Resize Array](class/resize-array.md) adds.
- A function's output that nothing sets.
- A Structure input with nothing connected to it.
- [Break Structure](class/break-structure.md) for a field the value lacks: the field's own default.

So a [Switch on Enum](class/switch-on-enum.md) after such a read runs the first member's output. Use the node's **Success** or **Found** to tell a missing value from a stored one.

## Undo a delete

Deleting an Enum member or a Structure field that is in use is one Undo step of the Enum's or Structure's tab. <kbd>Mod</kbd>+<kbd>Z</kbd> there brings the member or field back together with every value and wire the delete changed, in every asset, open or not, and saves those assets again. Redo deletes it again the same way.

- A value you changed after the delete keeps its new value, and so does an entry of a list whose entries you rearranged so that it can no longer be told from another. A wire is not put back when one of its nodes is gone or its input has another wire by then.
- The delete, its Undo and its Redo change everything or nothing. When an asset they need is read-only or locked by someone else, nothing changes and the editor names that asset.
- The other open tabs they change keep their unsaved edits but start a new Undo history, as after renaming a Class.
- As with any Undo history, the step is gone once you close the project.

## Built-in types

Haptic also provides Enums and Structures that are not assets but appear in the same pickers and **Add Node** lists, for example:

- Enums: **Collision Channel**, **Curve Interpolation**, **Curve Extrapolation**, **Easing Curve**, **Input Mode** (used by [Set Input Mode](class/set-input-mode.md)), **Key**, **Move to Result** (returned by [Move to](class/move-to.md)), **Particles Finished Reason**, **Platform** (returned by [Get Platform](class/get-platform.md)), **Render Target Mode**, **Timeline Loop Mode**, **Touch Phase** and **Touch Type**. **Easing Curve**, **Curve Interpolation** and **Text 2D Appear Transition** also list your [custom easing curves](curves-and-ranges.md#custom-easing-curves) after their members, each as its Class name followed by **(Custom)**; a value that names a Class you have since deleted is kept.
- Structures: **Hit Result** (returned by collision events and traces), **TagContainer**, **Save Game Info**, **Touch** (returned by the [touch nodes](../input/index.md#touch)), **Time** and **Date** (returned by [Get Time Now](class/get-time-now.md) and [Get Date Now](class/get-date-now.md)), **Seed** (read and advanced by the [Seeded Random](random-numbers.md#seeds) nodes), and **Timer Handle** (returned by [Set Timer by Event](class/set-timer-by-event.md)).
- **Data Tree Entry**: a Data Tree and one of its entries, picked from the tree. See [An entry in a variable](data.md#an-entry-in-a-variable).
- Ranges and curves: **Int Range**, **Float Range**, **Vector2 Range**, **Vector Range**, **Rotator Range**, **Float Curve**, **Vector Curve** and **Color Curve**, with their nodes. See [Curves and ranges](curves-and-ranges.md).

Vectors, Rotator, Color and Transform have their own Make and Break nodes, such as [Make Transform](class/make-transform.md) and [Break Color](class/break-color.md).

For larger sets of typed records, such as every weapon in the game, use [Data Definitions and Data Trees](data.md).
