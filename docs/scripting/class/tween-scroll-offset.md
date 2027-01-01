---
node: tween.scrollOffset
---

# Tween Scroll Offset

Scrolls a 2D Scroll Box, 2D Virtualized List or 2D Virtualized Grid from offset A to offset B over Duration seconds.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Exec | Exec |  |
| Target | 2D Scroll Box Component Reference | A 2D Scroll Box, 2D Virtualized List or 2D Virtualized Grid component, or the [default actor](../../scenes/actors.md#default-actors) that holds one. |
| A | Vector2 |  |
| B | Vector2 |  |
| Duration | Float | Seconds the tween takes, in game time. Defaults to 2; 0 or less writes B immediately. With a value that is not a number the tween does not start, with a warning. |
| Curve | EasingCurve | Easing shape, Linear by default. Back and Elastic curves can overshoot A and B. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Out | Exec | Runs at once, when the tween has started. |
| Completed | Exec | Runs once, when the tween is over: **B** is written, or something ended it before ([Notes](#notes)). |

## Notes

- Writes A when it starts, runs **Out**, interpolates to B, and runs **Completed** once B is written. At a **Duration** of 0 or less it writes B, then runs **Out**, and **Completed** in the next frame.
- When **A** or **B** holds a value that is not a finite number, the tween does not start, with a warning. Only **Out** runs then.
- Offsets are in pixels, as the **Scroll X** and **Scroll Y** settings, and are clamped to the measured content bounds.
- A new tween on the same property ends the running one where it is, and so does the end of its target. **Completed** of the one that ended still runs, in the next frame. Two graphs that each start such a tween again from **Completed** therefore take turns, one each frame, and neither gets to B.
- **Completed** never runs once the object that runs this graph is destroyed or its Scene is left, nor after the game ends.
- On an object it cannot change, such as one of another kind, the tween does not start either, with a warning in the **Output Log** naming the object.
- Latent: the tween runs on without pausing the rest of the game. What calls a Function waits for a tween in it only when the Function ends after **Completed**; from **Out** it can return at once.
