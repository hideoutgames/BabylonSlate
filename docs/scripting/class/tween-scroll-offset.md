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
| Duration | Float | Seconds the tween takes, in game time. Defaults to 2; 0 or less writes B immediately. A value that is not a number cancels the tween, with a warning. |
| Curve | EasingCurve | Easing shape, Linear by default. Back and Elastic curves can overshoot A and B. |

## Outputs

| Pin | Type |
| --- | --- |
| Completed | Exec |

## Notes

- Writes A when it starts, interpolates to B, and runs **Completed** once B is written.
- When **A** or **B** holds a value that is not a finite number, the tween is cancelled, with a warning.
- Offsets are in pixels, as the **Scroll X** and **Scroll Y** settings, and are clamped to the measured content bounds.
- A new tween on the same property cancels the running one, which then never runs **Completed**. The graph that waited for it ends there, with the loop around it and, when it waited in a function, what called that.
- An object this tween cannot change, such as one of another kind, cancels it too, with a warning in the **Output Log** naming the object.
- Latent: the node finishes later without pausing the rest of the game.
