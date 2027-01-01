---
node: input.projectCursorToScene
---

# Project Cursor to Scene

Casts a ray from the active camera through the cursor and returns what it hits.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Channel | CollisionChannel | Limits the trace to this collision channel. |
| Draw Debug | Bool | Off by default. Turn it on to draw the ray and the hit point. |
| Duration | Float | How long the debug drawing stays visible, in seconds. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Out | Exec |  |
| Hit Result | HitResult | The hit as a single structure. Use the separate pins when you need only some of its values. |
| Hit | Bool |  |
| Location | Vector3 |  |
| Normal | Vector3 |  |
| Distance | Float | Distance from the start of the ray to the hit. |
| Actor | Actor Reference | The actor that was hit. Empty on a miss. |
| World Origin | Vector3 | Where the ray starts: on the camera's near clip plane, under the cursor. |
| World Direction | Vector3 | The direction the ray points. |

## Notes

- Uses the camera the Scene is seen through: the possessed camera, which starts as the Scene's **Default Camera**, or the Scene's [Layer Camera](../../graphics/cameras.md#layer-camera) while no camera is possessed.
- The ray goes through the cursor's point on the view exactly as the last frame showed it, so it lands on what is drawn under the cursor. For a possessed camera that is the view of the Camera component in view, wherever that sits: at the end of a Spring Arm (with its lag and Camera Probe), on a bone, under a Camera Shake, or part way through a Possess Camera With Blend.
- The cursor position is read in the same pixels as [Get Cursor Position](get-cursor-position.md), so the game view's position on the page, the screen's pixel density and the render resolution do not change where the ray goes.
- In a Scene with 2D physics, it hits the [collider](../../components/collider.md) under the cursor on the 2D plane (Z 0), whichever camera is in view. The solid tiles of a [Tilemap](../../2d/tilemaps.md#collision) are hit anywhere in them, unless another collider is there too.
- On a miss, **Hit** is false and **Location** and **Normal** are zero.
- Called from a Scene Layer, it uses that layer's own view, including its camera's location, rotation and zoom, and finds objects only when the layer has physics enabled.
- Called from the content of a [Layer Component](../../components/layer-component.md), it starts from the point of the canvas under the cursor, on the panel in the world or on screen. Where the cursor is not on the canvas, or something hides the panel there, it is a miss, and **World Origin** and **World Direction** are zero.
