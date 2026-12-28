---
node: camera.setFieldOfView
---

# Set Field of View

Sets a camera's field of view in degrees.

## Inputs

| Pin | Type |
| --- | --- |
| In | Exec |
| Target | CameraComponent Reference |
| FOV | Float |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- Only perspective cameras use the field of view. Orthographic cameras use [**Set Orthographic Size**](set-orthographic-size.md) instead.
- A value that is not a finite number keeps the current one.
- On an actor without a Camera component the node does nothing, and Play warns once per node and actor, naming both, in the **Output Log** and the **Preview Session Report**.
