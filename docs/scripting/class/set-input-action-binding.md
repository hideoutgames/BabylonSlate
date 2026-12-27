---
node: input.setActionBinding
---

# Set Input Action Binding

Changes the key of an existing Input Action binding.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Exec | Exec |  |
| Input Binding | InputBinding | The binding to change, as returned by [**Get Input Bindings**](get-input-bindings.md). |
| Key | Key | The new key, mouse button or gamepad control. |

## Outputs

| Pin | Type |
| --- | --- |
| Then | Exec |
| Success | Bool |

## Notes

- The binding keeps its modifiers, and only the key changes.
- Changes apply to the running game as player overrides and do not edit the Input asset.
- **Success** is false when the binding no longer exists, or **Key** is None, **Mouse X** or **Mouse Y**: an action cannot use the mouse's movement.
