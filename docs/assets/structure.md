---
asset: Structure
---

# Structure

A user-defined record of typed fields, such as a weapon's name, damage and range.

## Create

In the **Content Browser**, choose **New Asset > Scripting > Structure**.

## Editor

Double-tap a Structure to open it.

- **Members**: one row per field, with its name and type. Tap a row to select it; double-tap its name (or press F2) to rename it. Tap **Add Field** (**+**) to add one, **Duplicate Field** (<kbd>Mod</kbd>+<kbd>D</kbd>) to add a copy of the selected one, with all its settings and a free name, right after it, and **Remove Field** (<kbd>Delete</kbd>) to delete the selected one. The arrows move a field up or down.
- **Inspector**: the selected field's settings.

## Settings

| Setting | Description |
| --- | --- |
| Name | The field's name. It cannot be empty or the same as another field's name (capitals count); a refused name is not applied, and the reason shows under it. Any other characters are allowed. |
| Type | The kind of value the field holds. See [Pin Types](../scripting/pin-types.md). |
| Enum Type, Record Type | For an **Enum** or **Structure / Data Definition** field: which Enum, Structure or Data Definition it uses. |
| Container | **Single**, **Array** or **Map**. A Map also asks for a **Key Type**. Changing it empties the field's default. |
| Loading | For Asset and Class fields. **Hard (Load With Owner)**, the default, loads with the object that holds it; **Soft (Load on Demand)** loads on first use. Make and Break draw a Soft field's pin dashed. See [Soft and Hard assets](../scripting/variables.md#soft-and-hard-assets). |
| Unit | For Int, Float and Vector fields. A unit, such as **Pixels**, shown after the value wherever the field is edited. The value is unchanged. **None** by default. |
| Default | The field's starting value. The editor depends on the type. An Array lists its items and a Map its entries, with **Add Item** or **Add Entry**. |

## Notes

- Choose **Structure / Data Definition** as a variable or pin type, then pick the Structure under **Record Type**.
- For each Structure, **Add Node** lists a **Make** node with one input per field and a **Break** node with one output per field.
- Stored values and the wires to a field's pin on Make and Break nodes follow the field itself, not its name, so renaming a field keeps them. Removing a field removes it from every stored value of the Structure after the **Delete** dialog. See [Structures and Enums](../scripting/structures-and-enums.md#create-a-structure).
- **Duplicate** gives the copy its own fields.

## Related

- [Structures and Enums](../scripting/structures-and-enums.md)
- [Make Structure](../scripting/class/make-structure.md)
- [Break Structure](../scripting/class/break-structure.md)
- [Enum](enum.md)
- [Data Definition](data-definition.md)
