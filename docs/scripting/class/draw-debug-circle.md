---
node: debug.drawCircle
---

# Draw Debug Circle

Draws a circle outline at a world position.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Center | Vector3 |  |
| Radius | Float | Circle radius in world units. Defaults to 50. |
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
- The circle lies flat in the X-Y plane before **Rotation** is applied.
