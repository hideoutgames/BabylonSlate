---
node: array.sort
---

# Sort Array

Puts the items of the array variable connected to **Target Array** in ascending or descending order.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Exec | Exec |  |
| Target Array | Array of Wildcard | The array variable to change. |
| Descending | Boolean | Largest first when on. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Then | Exec |  |

## Notes

- Changes the variable itself, so every later read of it sees the change. Another variable that was set from it keeps its own copy; see [Arrays and maps](../variables.md#arrays-and-maps).
- **Target Array** is a [reference pin](../pin-types.md#reference-pins): connect the Get node of an Array variable (of this Class, a parent Class or, through its **Target**, another object), a local variable or a [Pass-By-Reference](../functions.md#pass-by-reference) input. A value from any other node, such as [Make Array](make-array.md), [Slice Array](slice-array.md) or a Structure's field, is an error: there is no variable to change.
- Numbers sort by value and text by character code, so capital letters come before lower-case ones.
- Sorts numbers, text, Booleans (false first), Enums by member name and Tags. Other items, such as vectors, Structures or objects, keep their order, and the graph shows a warning on the node.
- To keep the original order as well, set a second variable from the first and sort one of them.
