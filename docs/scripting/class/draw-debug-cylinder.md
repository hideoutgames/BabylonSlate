---
node: debug.drawCylinder
---

# Draw Debug Cylinder

Draws a wireframe cylinder between two world positions.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Start | Vector3 | Centre of the first end cap. |
| End | Vector3 | Centre of the second end cap. Defaults to 0, 100, 0. |
| Radius | Float | Cylinder radius in world units. Defaults to 25. |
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
