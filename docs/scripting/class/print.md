---
node: debug.print
---

# Print

Shows any value as on-screen text while the game runs. Lines appear at the top left of the game view, under Stats, newest first.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Value | Any | Any value to show. Left unconnected, it shows an empty line. |
| Key | String | Messages with the same key replace each other in place. Leave empty to add a new line each time. |
| Duration | Float | Seconds the text stays on screen. Defaults to 2; 0 or less shows it for one frame. |
| Color | Color | Text color. Defaults to white, and a color with zero alpha is shown fully opaque. |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Settings

| Setting | Description |
| --- | --- |
| Node State | **Development Only** by default. Set it to **Enabled** to keep the node in exported games. |

## Notes

- Haptic converts the value to text, so numbers, vectors, arrays and structures can be connected directly. A Tag shows as its path, such as `Enemy.Boss`.
- Numbers are rounded for display, so 0.1 + 0.2 shows as 0.3 and 89.99999999999999 as 90 ([numbers as text](../pin-types.md#numbers-as-text)).
- Skipped in exported games unless you set its **Node State** to **Enabled** in the **Inspector**.
