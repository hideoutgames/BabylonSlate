---
node: tween.renderTransformTranslation
---

# Tween Render Transform Translation

Moves the drawing of a Scene Layer actor or component from render translation A to B over Duration seconds.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Exec | Exec |  |
| Target | Object Reference | A Scene Layer actor or one of its components. Left unconnected the pin shows **Self** and uses the object running the graph. Any other object cancels the tween. |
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
- A new tween of the same value on the same object cancels the running one, which then never runs **Completed**. The graph that waited for it ends there, with the loop around it and, when it waited in a function, what called that.
- An object this tween cannot change, such as one of another kind, cancels it too, with a warning in the **Output Log** naming the object.
- A render transform changes only what is drawn: placement, size, the hit area and the location, rotation and scale scripts read stay as they were. See [Render Transform](../../scenes/scene-layers.md#render-transform). Each step only redraws: it never lays the layer out again.
- Latent: the node finishes later without pausing the rest of the game.
