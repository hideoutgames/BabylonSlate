---
node: tween.layoutSize
---

# Tween Layout Size

Resizes a 2D layout component from size A to size B over Duration seconds.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Exec | Exec |  |
| Target | ActorComponent Reference | 2D layout component such as a box or scroll box, or the [default actor](../../scenes/actors.md#default-actors) that holds one. |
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
- Only dimensions set to Fixed change, in pixels, the unit the box's Width and Height use. If neither width nor height is Fixed, the tween is cancelled.
- A new tween on the same property cancels the running one, which then never runs **Completed**. The graph that waited for it ends there, with the loop around it and, when it waited in a function, what called that.
- An object this tween cannot change, such as one of another kind, cancels it too, with a warning in the **Output Log** naming the object.
- Latent: the node finishes later without pausing the rest of the game.
