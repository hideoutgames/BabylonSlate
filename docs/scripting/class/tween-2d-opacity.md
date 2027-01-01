---
node: tween.opacity
---

# Tween 2D Opacity

Fades the opacity of a 2D component from A to B over Duration seconds. Everything the component holds fades with it.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Exec | Exec |  |
| Target | ActorComponent Reference | 2D component with opacity, such as 2D Texture, 2D Panel, 2D Text, a 2D control, a layout box, 2D Button or Post-Processing Panel, or the [default actor](../../scenes/actors.md#default-actors) that holds one. |
| A | Float |  |
| B | Float |  |
| Duration | Float | Seconds the tween takes, in game time. Defaults to 2; 0 or less writes B immediately. A value that is not a number cancels the tween, with a warning. |
| Curve | EasingCurve | Easing shape, Linear by default. Back and Elastic curves can overshoot A and B. |

## Outputs

| Pin | Type |
| --- | --- |
| Completed | Exec |

## Notes

- Writes A when it starts, interpolates to B, and runs **Completed** once B is written.
- When **A** or **B** holds a value that is not a finite number, the tween is cancelled, with a warning.
- Opacity runs from 0 (invisible) to 1 (opaque); values outside that range are clamped.
- It writes the component's own Opacity. What the component holds draws at its own Opacity times this one ([Opacity](../../scenes/scene-layers.md#opacity)).
- A new tween on the same property cancels the running one, which then never runs **Completed**. The graph that waited for it ends there, with the loop around it and, when it waited in a function, what called that.
- An object this tween cannot change, such as one of another kind, cancels it too, with a warning in the **Output Log** naming the object.
- Latent: the node finishes later without pausing the rest of the game.
