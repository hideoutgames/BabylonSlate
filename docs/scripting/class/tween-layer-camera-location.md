---
node: tween.layerCameraLocation
---

# Tween Layer Camera Location

Pans a Layer Camera from location A to location B over Duration seconds.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Exec | Exec |  |
| Target | LayerCamera Reference | The Layer Camera that moves: a Scene's or a Scene Layer's. |
| A | Vector2 |  |
| B | Vector2 |  |
| Duration | Float | Seconds the tween takes, in game time. Defaults to 2; 0 or less writes B immediately. With a value that is not a number the tween does not start, with a warning. |
| Curve | EasingCurve | Easing shape, Linear by default. Back and Elastic curves can overshoot A and B. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Out | Exec | Runs at once, while the tween runs on. |
| Completed | Exec | Runs once, when the tween is over: **B** is written, something ended it before, or it could not start ([Notes](#notes)). |

## Notes

- Writes A when it starts, runs **Out**, interpolates to B, and runs **Completed** once B is written. At a **Duration** of 0 or less it writes B, then runs **Out**, and **Completed** in the next frame. To start from where the camera is, connect the camera's **Get Camera Location** to A.
- When the tween cannot start, **Out** runs all the same, and **Completed** in the next frame. It cannot when **A** or **B** holds a value that is not a finite number, with a warning.
- Locations are the point at the centre of the view: world units for a Scene's Layer Camera, layer units for a Scene Layer's. See [Layer Camera](../../graphics/cameras.md#layer-camera).
- A new tween of the same camera's location, a [**Tween Vector2**](tween-vector2.md) on its **Get Camera Location** included, ends the running one where it is, and so does removing the camera's Scene or Scene Layer. **Completed** of the one that ended still runs, in the next frame. Two graphs that each start such a tween again from **Completed** therefore take turns, one each frame, and neither gets to B.
- **Completed** never runs once the object that runs this graph is destroyed or its Scene is left, nor after the game ends.
- On an object it cannot change, such as one of another kind, the tween does not start either, with a warning in the **Output Log** naming the object.
- Latent: the tween runs on without pausing the rest of the game. With **Completed** connected, a loop around the node starts its next pass once the tween is over, and what calls a Function goes on once the tween is over when the Function ends after **Completed**; from **Out** it returns at once. With nothing on **Completed**, neither waits.
