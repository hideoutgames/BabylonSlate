---
node: tween.actorTransform
---

# Tween Actor Transform

Moves, rotates and scales an actor from Transform A to Transform B together.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Exec | Exec |  |
| Target | Actor Reference | Actor to move. Left unconnected the pin shows **Self** and moves the actor running the graph. If a connected reference is empty or destroyed, the tween is cancelled. |
| A | Transform | Defaults to no offset, no rotation and a scale of 1. |
| B | Transform | Defaults to no offset, no rotation and a scale of 1. |
| Duration | Float | Seconds the tween takes, in game time. Defaults to 2; 0 or less writes B immediately. A value that is not a number cancels the tween, with a warning. |
| Curve | EasingCurve | Easing shape, Linear by default. Back and Elastic curves can overshoot A and B. |
| Space | TweenSpace | Local (default) is relative to the parent; World uses world coordinates and follows a moving parent. |

## Outputs

| Pin | Type |
| --- | --- |
| Completed | Exec |

## Notes

- Writes A when it starts, interpolates to B, and runs **Completed** once B is written.
- When **A** or **B** holds a value that is not a finite number, the tween is cancelled, with a warning.
- It claims position, rotation and scale together, so it also cancels separate tweens on any of them.
- A new tween on the same property cancels the running one, which then never runs **Completed**. The graph that waited for it ends there, with the loop around it and, when it waited in a function, what called that.
- An object this tween cannot change, such as one of another kind, cancels it too, with a warning in the **Output Log** naming the object.
- Latent: the node finishes later without pausing the rest of the game.
