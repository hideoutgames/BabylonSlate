---
node: debug.drawCone
---

# Draw Debug Cone

Draws a wireframe cone from a tip point along a direction.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Origin | Vector3 | Position of the cone's tip. |
| Direction | Vector3 | Direction the cone points. A zero vector points it up. Defaults to 0, 1, 0. |
| Length | Float | Distance from the tip to the circular base, in world units. Defaults to 100. |
| Angle | Float | Half-angle at the tip in degrees. Limited to 0 to 89. Defaults to 30. |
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
