---
node: debug.drawFrustum
---

# Draw Debug Frustum

Draws a camera view frustum from a position and rotation.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Origin | Vector3 |  |
| Rotation | Rotator | Orientation in degrees (pitch, yaw, roll). |
| FOV | Float | Vertical field of view in degrees. Limited to 1 to 179. Defaults to 90. |
| Aspect | Float | Width divided by height. Defaults to 16:9. |
| Near | Float | Distance from Origin to the near plane, in world units. Defaults to 10. |
| Far | Float | Distance from Origin to the far plane, in world units. Defaults to 1000. |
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
