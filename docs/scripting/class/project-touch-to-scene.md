---
node: input.projectTouchToScene
---

# Project Touch to Scene

Casts a ray from the active camera through a touch and returns what it hits.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Finger | Int | The finger number of the touch to cast through. |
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
| World Origin | Vector3 | Where the ray starts: on the camera's near clip plane, under the touch. |
| World Direction | Vector3 | The direction the ray points. |

## Notes

- Works like [Project Cursor to Scene](project-cursor-to-scene.md), at the touch's **Position** instead of the cursor's: the ray goes through the point under the finger on the view exactly as the last frame showed it, whatever the screen's pixel density or the render resolution. In 2D it hits the same colliders, solid tiles too.
- A finger with no touch this tick is a miss, and no ray is drawn. A touch that ended this tick can still be cast through.
- Called from a Scene Layer, it uses that layer's own view and finds objects only when the layer has physics enabled.
- Called from the content of a [Layer Component](../../components/layer-component.md), it starts from the point of the canvas under the finger, on the panel in the world or on screen. Where the finger is not on the canvas, or something hides the panel there, it is a miss, and **World Origin** and **World Direction** are zero.
