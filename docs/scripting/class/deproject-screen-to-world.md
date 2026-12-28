---
node: camera.deprojectScreenToWorld
---

# Deproject Screen to World

Returns the ray from the camera through a point on the game view.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Screen Position | Vector2 | In pixels from the top-left corner of the game view, the same pixels as [Get Cursor Position](get-cursor-position.md). |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| World Origin | Vector3 | Where the ray starts: on the camera's near clip plane, under the point. |
| World Direction | Vector3 | The direction the ray points, one unit long. |
| World Location | Vector3 | In a 2D Scene, the point on the 2D plane (Z 0) under the screen point. In a 3D Scene, the same as **World Origin**. |

## Notes

- Uses the view the Scene is drawn through: the possessed camera's, otherwise the Scene's 2D camera. Called from a Scene Layer, it still uses the Scene's view.
- It is the ray [Project Cursor to Scene](project-cursor-to-scene.md) casts, without the trace. To find what is under the point, pass **World Origin** and a point along **World Direction** to [Line Trace](line-trace.md). With 2D physics, whose traces run only along the 2D plane, pass **World Location** to [Sphere Overlap Actors](sphere-overlap-actors.md) instead.
- [Project World to Screen](project-world-to-screen.md) goes the other way: a point along the ray projects back to **Screen Position**.
