---
node: debug.drawRectangle
---

# Draw Debug Rectangle

Draws a rectangle outline at a world position.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Center | Vector3 |  |
| Width | Float | Size along the rectangle's X axis, in world units. Defaults to 100. |
| Height | Float | Size along the rectangle's Y axis, in world units. Defaults to 100. |
| Rotation | Rotator | Orientation in degrees (pitch, yaw, roll). |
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
- The rectangle lies flat in the X-Y plane before **Rotation** is applied.
