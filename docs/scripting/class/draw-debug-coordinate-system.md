---
node: debug.drawCoordinateSystem
---

# Draw Debug Coordinate System

Draws red, green and blue axis lines for a position and rotation.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Origin | Vector3 |  |
| Rotation | Rotator | Orientation in degrees (pitch, yaw, roll). |
| Scale | Float | Length of each axis line in world units. Defaults to 100. |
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
- The X axis is red, Y is green and Z is blue.
