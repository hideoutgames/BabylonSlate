---
node: tween.layerCameraRotation
---

# Tween Layer Camera Rotation

Turns a Layer Camera from angle A to angle B over Duration seconds.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Exec | Exec |  |
| Target | LayerCamera Reference | The Layer Camera that turns: a Scene's or a Scene Layer's. |
| A | Float | Degrees. |
| B | Float | Degrees. |
| Duration | Float | Seconds the tween takes, in game time. Defaults to 2; 0 or less writes B immediately. With a value that is not a number the tween does not start, with a warning. |
| Curve | EasingCurve | Easing shape, Linear by default. Back and Elastic curves can overshoot A and B. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Out | Exec | Runs at once, when the tween has started. |
| Completed | Exec | Runs once, when the tween is over: **B** is written, or something ended it before ([Notes](#notes)). |

## Notes

- Writes A when it starts, runs **Out**, interpolates to B, and runs **Completed** once B is written. At a **Duration** of 0 or less it writes B, then runs **Out**, and **Completed** in the next frame. The angle is not wrapped: tweening from 0 to 720 turns the camera twice.
- When **A** or **B** holds a value that is not a finite number, the tween does not start, with a warning. Only **Out** runs then.
- Positive angles turn the camera counter-clockwise, so the view's content turns clockwise on screen. See [Layer Camera](../../graphics/cameras.md#layer-camera).
- A new tween on the same property ends the running one where it is, and so does removing the camera's Scene or Scene Layer. **Completed** of the one that ended still runs, in the next frame. Two graphs that each start such a tween again from **Completed** therefore take turns, one each frame, and neither gets to B.
- **Completed** never runs once the object that runs this graph is destroyed or its Scene is left, nor after the game ends.
- On an object it cannot change, such as one of another kind, the tween does not start either, with a warning in the **Output Log** naming the object.
- Latent: the tween runs on without pausing the rest of the game. What calls a Function waits for a tween in it only when the Function ends after **Completed**; from **Out** it can return at once.
