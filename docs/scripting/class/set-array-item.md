---
node: array.set
---

# Set Array Item

Replaces the item at an index of the array variable connected to **Target Array**.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Exec | Exec |  |
| Target Array | Array of Wildcard | The array variable to change. |
| Index | Integer |  |
| Item | Wildcard |  |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Then | Exec |  |
| Success | Boolean | True when **Index** was inside the array and the item was replaced. |

## Notes

- Changes the variable itself, so every later read of it sees the change. Another variable that was set from it keeps its own copy; see [Arrays and maps](../variables.md#arrays-and-maps).
- **Target Array** is a [reference pin](../pin-types.md#reference-pins): connect the Get node of an Array variable (of this Class, a parent Class or, through its **Target**, another object), a local variable or a [Pass-By-Reference](../functions.md#pass-by-reference) input. A value from any other node, such as [Make Array](make-array.md), [Slice Array](slice-array.md) or a Structure's field, is an error: there is no variable to change.
- An **Index** outside the array leaves it unchanged and sets **Success** to false, so items are never added.
