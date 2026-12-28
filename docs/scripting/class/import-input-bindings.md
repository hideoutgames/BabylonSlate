---
node: input.importBindings
---

# Import Input Bindings

Applies binding changes exported earlier, replacing the current changes.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Exec | Exec |  |
| Data | String | Text returned by [**Export Input Bindings**](export-input-bindings.md). |

## Outputs

| Pin | Type |
| --- | --- |
| Then | Exec |
| Success | Bool |

## Notes

- Nothing changes and **Success** is false when the text is not valid output from [**Export Input Bindings**](export-input-bindings.md).
- A saved change for an action, axis or binding the game no longer has, such as one from before an update, is skipped; the rest applies and **Success** is true. The Output Log says how many were skipped.
