---
node: debug.printString
---

# Print String

Shows a string as on-screen text while the game runs. Lines appear at the top left of the game view, under Stats, newest first.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| In String | String |  |
| Key | String | Messages with the same key replace each other in place. Leave empty to add a new line each time. |
| Duration | Float | Seconds the text stays on screen. Defaults to 2; 0 or less shows it for one frame. |
| Color | Color | Text colour. Defaults to white, and a colour with zero alpha is shown fully opaque. |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Settings

| Setting | Description |
| --- | --- |
| Node State | **Development Only** by default. Set it to **Enabled** to keep the node in exported games. |

## Notes

- Use [**Print**](print.md) instead to show numbers, vectors or other values without converting them first.
- Skipped in exported games unless you set its **Node State** to **Enabled** in the **Inspector**.
