---
node: debug.drawPoint
---

# Draw Debug Point

Draws a small three-axis cross at a world position.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Position | Vector3 |  |
| Size | Float | Overall width of the cross in world units. Defaults to 10. |
| Color | Color | Line color. Alpha is ignored. Defaults to white. |
| Duration | Float | Seconds the shape stays visible. 0 shows it for one frame, so call the node every frame to keep it on screen. |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Settings

| Setting | Description |
| --- | --- |
| Node State | **Development Only** by default. Set it to **Enabled** to keep the node in exported games. |

## Notes

- Draws in world space while the game runs, and is skipped in exported games unless you set its **Node State** to **Enabled** in the **Inspector**.
