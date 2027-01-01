---
node: camera.setOrthographicSize
---

# Set Orthographic Size

Sets half the height of an orthographic camera's view, in world units.

## Inputs

| Pin | Type |
| --- | --- |
| In | Exec |
| Target | CameraComponent Reference |
| Size | Float |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- A larger size shows more of the scene. The width follows the aspect ratio of the view.
- Only orthographic cameras use this value. Perspective cameras use their field of view.
- With [pixel-matched cameras](../../graphics/cameras.md#pixel-matched-cameras), the view moves to the whole pixel scale nearest the size.
- A size below 10 sets 10. A script can go beyond the 5000 that the **Inspector** ends at.
- A value that is not a finite number keeps the current one.
- On an actor without a Camera component the node does nothing, and Play warns once per node and actor, naming both, in the **Output Log** and the **Preview Session Report**.
