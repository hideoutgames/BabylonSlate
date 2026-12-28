---
node: array.resize
---

# Resize Array

Cuts or extends the array variable connected to **Target Array** to a number of items.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Exec | Exec |  |
| Target Array | Array of Any | The array variable to change. |
| Size | Int | How many items the array holds afterwards. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Then | Exec |  |

## Notes

- Changes the variable itself, so every later read of it sees the change. Another variable that was set from it keeps its own copy; see [Arrays and maps](../variables.md#arrays-and-maps).
- **Target Array** is a [reference pin](../pin-types.md#reference-pins): connect the Get node of an Array variable (of this Class, a parent Class or, through its **Target**, another object), a local variable or a [Pass-By-Reference](../functions.md#pass-by-reference) input. A value from any other node, such as [Make Array](make-array.md), [Slice Array](slice-array.md) or a Structure's field, is an error: there is no variable to change.
- New items take the item type's default value, such as 0, an empty string, an Enum's first member or a new [Structure](../structures-and-enums.md#missing-values) value.
- **Size** is at most 100000: a larger Size gives 100000 items, and a Size below 0 empties the array.
