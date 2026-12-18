---
node: array.appendArray
---

# Append Array

Adds the items of a second array to the end of the array variable connected to **Target Array**.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Exec | Exec |  |
| Target Array | Array of Wildcard | The array variable to change. |
| Other | Array of Wildcard | The items to add, in order. **Other** is not changed. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Then | Exec |  |

## Notes

- Changes the variable itself, so every later read of it sees the change. Another variable that was set from it keeps its own copy; see [Arrays and maps](../variables.md#arrays-and-maps).
- **Target Array** is a [reference pin](../pin-types.md#reference-pins): connect the Get node of an Array variable (of this Class, a parent Class or, through its **Target**, another object), a local variable or a [Pass-By-Reference](../functions.md#pass-by-reference) input. A value from any other node, such as [Make Array](make-array.md), [Slice Array](slice-array.md) or a Structure's field, is an error: there is no variable to change.
- **Other** is read once, before anything is added, so appending a variable to itself adds its items once.
