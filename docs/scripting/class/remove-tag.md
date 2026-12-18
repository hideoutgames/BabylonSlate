---
node: tags.remove
---

# Remove Tag

Removes a Tag from the TagContainer variable connected to **Target Tags**.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Exec | Exec |  |
| Target Tags | TagContainer | The TagContainer variable to change. |
| Tag | Tag |  |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Then | Exec |  |

## Notes

- Changes the variable itself, so every later read of it sees the change. Another variable that was set from it keeps the Tags it had; see [Arrays and maps](../variables.md#arrays-and-maps).
- **Target Tags** is a [reference pin](../pin-types.md#reference-pins): connect the Get node of a TagContainer variable (of this Class, a parent Class or, through its **Target**, another object), a local variable or a [Pass-By-Reference](../functions.md#pass-by-reference) input. A value from any other node, such as [Make TagContainer](make-tagcontainer.md), is an error: there is no variable to change.
- Only that exact Tag is removed, not its parents or children.
