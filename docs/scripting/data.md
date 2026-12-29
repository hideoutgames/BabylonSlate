# Data Definitions and Data Trees

A Data Definition describes a typed record, such as a weapon's damage, price and icon. A Data Tree holds many named entries of such records in a hierarchy, and scripts read them by path.

## Set up the data

1. In the **Content Browser**, choose **New Asset > Data > Data Definition**. In **Fields**, choose **Add Field** for each value, then set its type, default value and rules such as **Required** in the **Inspector**. See [Data Definition](../assets/data-definition.md).
2. Choose **New Asset > Data > Data Tree** and optionally pick a **Default Definition**.
3. Open the tree. In **Tree**, add root and child entries. Select an entry and fill in its fields in **Values**. **Entries** shows a branch as a table, and **Validation** lists problems. See [Data Tree](../assets/data-tree.md).

An entry uses the nearest Data Definition set on itself, its parents or the tree. Set an entry's Definition to None to make it a grouping branch with no values: None applies to that entry only, so its children still use the nearest Definition above it, or the tree's **Default Definition**. For a whole branch without values, set None on each of its entries. New entries start from the Definition's defaults; after that each entry keeps its own values.

## Entry paths

Scripts find entries by their name path from the tree root, such as `Weapons/Swords/Iron Sword`.

- Paths are exact and case-sensitive. They leave out the tree's own name and have no leading or trailing slash.
- An empty path means the tree root.
- Renaming or moving an entry changes its path and the paths of its children. Nodes that still use an old path show it as missing until you pick the entry again. A [Data Tree Entry](#an-entry-in-a-variable) value follows the entry instead.

## Read data in scripts

For each Data Definition, **Add Node** lists a typed **Read** *Name* **Data** node, such as **Read Weapon Data**. See [Read Data Entry](class/read-data-entry.md).

1. Place the node and choose the **Tree**. The **Entry Path** picker then lists the tree's entries.
2. Use **Value**, the entry's fields as one record. Wire it into **Break** *Name* **Data** to get each field.
3. Check **Found** with a [Branch](class/branch.md) first. It is false when the entry is missing or uses another Definition.

### When the tree or path comes from a connection

The type of **Value** is set when you build the graph, not while the game runs. When the Tree or Entry Path is connected, the editor cannot tell which entry it will be, so pick the Data Definition you expect yourself:

1. Place **Read Unknown Data Entry**, connect **Tree** and **Entry Path**, and pick the Definition on its **Data Definition** pin. **Value** takes that Definition's type.
2. Wire **Value** into **Break** *Name* **Data**, and check **Found** first: it is false when the entry uses another Definition.
3. If a tree mixes Definitions, such as weapons and potions, use one node per Definition on the same path and check each **Found**.

The **Data Definition** pin cannot be connected, because a connection could not set the type of **Value** before the game runs.

| Node | What it does |
| --- | --- |
| [Read Data Entry](class/read-data-entry.md) | Reads one entry from a tree that is already loaded. |
| [Read Unknown Data Entry](class/read-unknown-data-entry.md) | Reads one entry from a loaded tree as the Data Definition picked on its pin. |
| [Read Unknown Data Entry (Async)](class/read-unknown-data-entry-async.md) | Loads a tree chosen while the game runs, then reads one entry as the Data Definition picked on its pin. |
| [Get Data Children](class/get-data-children.md), [Get Data Descendants](class/get-data-descendants.md) | Return the paths below an entry, for example to loop over every weapon. |
| [Get Data Parent](class/get-data-parent.md) | Returns the path of an entry's parent. |

A tree loads with its class when it is chosen on the node or comes from a variable of the same class. Any other tree, such as one returned by another object or an Asset Registry search, must be loaded first, with **Read Unknown Data Entry (Async)** or [Load Asset (Async)](class/load-asset-async.md).

## An entry in a variable

The built-in Structure **Data Tree Entry** holds a Data Tree and one of its entries, such as the weapon a character starts with. Choose **Structure / Data Definition** as the type of a variable, a Structure or Data Definition field, a Save Game field or a function's input, then pick **Data Tree Entry** under **Record Type**. Arrays and Maps can hold it too.

| Row | What it holds |
| --- | --- |
| **Tree** | The Data Tree. |
| **Entry** | An entry of that tree, picked from its paths. It is disabled until a **Tree** is chosen. When you pick another Tree, the entry stays if the new tree has one at the same path and is cleared if not. |

To read the entry, wire the variable into **Break Data Tree Entry**, then its **Tree** and **Entry** into the **Tree** and **Entry Path** of a **Read** *Name* **Data** node, and choose the **Data Definition** on that node. **Make Data Tree Entry** and **Set Data Tree Entry Members** build a value: with a Tree picked on the node, their **Entry** pin lists its entries. An input that takes a whole Data Tree Entry shows both pickers on the node.

- A value you pick in the editor follows its entry: rename or move the entry, and the value shows the new path and your game reads the same entry.
- The tree loads with whatever holds the value: a Class, a Scene, a node or another Data Tree. In a Save Game field it does not, as with an Asset field.
- When the entry is removed, **Entry** shows **Missing Entry** with the path last stored, and **Compiler Results** shows a warning that names where the value is. The path is stored when you pick or change the value, so after a rename it can be the old one. When the Data Tree is deleted, the value is cleared.
- A value your game builds while it runs, with Make or Set Members, holds the path alone, so it does not follow a rename. A path typed or picked on one of those nodes does not either.
- A saved game keeps the path it was saved with: renaming the entry in a later version of your game does not change saves already on a device.

## Records in variables

A Data Definition also works as a type. Choose **Structure / Data Definition** as a variable's type, then pick the Definition under **Record Type**. **Make** *Name* **Data** builds a record and **Break** *Name* **Data** splits one into its fields.

## Notes

- **Value** is a copy. Changing it in a script never changes the Data Tree asset.
- Editor tools can create and edit Data Trees with the editable data nodes; see [Editor Scripting](editor-scripting.md).
- For one small record type, a [Structure](structures-and-enums.md) is simpler.
