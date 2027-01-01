---
node: tween.textOutlineColor
---

# Tween Text Outline Color

Blends the outline color of a 2D text component from A to B over Duration seconds.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Exec | Exec |  |
| Target | ActorComponent Reference | A 2D Text or 2D Rich Text component, or the [default actor](../../scenes/actors.md#default-actors) that holds one. |
| A | Color | Default 1, 1, 1, 1. |
| B | Color | Default 1, 1, 1, 1. |
| Duration | Float | Seconds the tween takes, in game time. Defaults to 2; 0 or less writes B immediately. A value that is not a number cancels the tween, with a warning. |
| Curve | EasingCurve | Easing shape, Linear by default. Back and Elastic curves can overshoot A and B. |

## Outputs

| Pin | Type |
| --- | --- |
| Completed | Exec |

## Notes

- Writes A when it starts, interpolates to B, and runs **Completed** once B is written.
- When **A** or **B** holds a value that is not a finite number, the tween is cancelled, with a warning.
- Only the red, green and blue channels are applied.
- A new tween on the same property cancels the running one, which then never runs **Completed**. The graph that waited for it ends there, with the loop around it and, when it waited in a function, what called that.
- An object this tween cannot change, such as one of another kind, cancels it too, with a warning in the **Output Log** naming the object.
- Latent: the node finishes later without pausing the rest of the game.
