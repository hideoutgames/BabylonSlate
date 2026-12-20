---
node: array.sortByField
---

# Sort Array by Field

Puts the Structures in the array variable connected to **Target Array** in order of one field, picked on the node.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Exec | Exec |  |
| Target Array | Array of Wildcard | The array variable of a Structure to change. |
| Descending | Boolean | Largest first when on. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Then | Exec |  |

## Notes

- Connect an Array of a Structure to **Target Array**, then pick the field to sort by from the dropdown on the node. It lists the Structure's fields by name; until an Array of a Structure is connected it stays disabled.
- Orders the way [Sort Array](sort-array.md) does: numbers by value, text by character code (capital letters first), Booleans false first and Tags. Enum fields sort by the order of the Enum's members, not by their names.
- Items with equal values keep their order, ascending and descending alike.
- A field of another type, such as a vector, a Structure, an object, an Array or a Map, is an error, as are an Array of something other than a Structure, no field picked, and a field the Structure no longer has.
- The node keeps the field you picked when you rename it in the Structure, and shows the new name. When you delete the field, the dropdown reads **Missing Field** until you pick another.
- Changes the variable itself; **Target Array** is a [reference pin](../pin-types.md#reference-pins), as on [Sort Array](sort-array.md).
- [Code](../code.md) has no function for this node: sort the array with JavaScript's `sort`.
