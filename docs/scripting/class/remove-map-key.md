---
node: map.remove
---

# Remove Map Key

Removes a key and its value from the map variable connected to **Target Map**.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Exec | Exec |  |
| Target Map | Map of Wildcard to Wildcard | The map variable to change. |
| Key | Wildcard |  |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Then | Exec |  |
| Removed | Boolean | True when the map held **Key** and it was removed. |

## Notes

- Changes the variable itself, so every later read of it sees the change. Another variable that was set from it keeps its own copy; see [Arrays and maps](../variables.md#arrays-and-maps).
- **Target Map** is a [reference pin](../pin-types.md#reference-pins): connect the Get node of a Map variable (of this Class, a parent Class or, through its **Target**, another object), a local variable or a [Pass-By-Reference](../functions.md#pass-by-reference) input. A value from any other node, such as [Make Map](make-map.md), is an error: there is no variable to change.
- A missing key leaves the map unchanged and sets **Removed** to false.
