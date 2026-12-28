---
node: array.findByField
---

# Find Array Item by Field

Returns the first Structure in an array whose field, picked on the node, equals a value.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Array | Array of Any | The array of a Structure to search. |
| Value | Any | The value to look for. It takes the type of the picked field. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Item | Any | The first item whose field equals Value. |
| Index | Int | The item's index, or -1 when no item matches. |
| Found | Bool | True when an item matches. |

## Notes

- Connect an Array of a Structure to **Array**, then pick the field to compare from the dropdown on the node. It lists the Structure's fields by name; until an Array of a Structure is connected it stays disabled.
- Compares the way [Find Array Item](find-array-item.md) does: vectors, rotators, colors, transforms and Structures by their values, objects by which object they are.
- When no item matches, **Item** is a new value of the Structure, each field at its default, **Index** is -1 and **Found** is false.
- An Array or a Map field cannot be compared, which is an error, as are an Array of something other than a Structure, no field picked, and a field the Structure no longer has.
- The node keeps the field you picked when you rename it in the Structure, and shows the new name. When you delete the field, the dropdown reads **Missing Field** until you pick another. When you change the field's type, **Value** changes with it, and a wire into it that no longer fits shows an error.
- In [Code](../code.md), `Engine.Array.findArrayItemByField(array, field, value)` takes the field's name and returns `{ item, index, found }`, with `item` null when no item matches.
