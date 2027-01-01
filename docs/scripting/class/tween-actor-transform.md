---
node: tween.actorTransform
---

# Tween Actor Transform

Moves, rotates and scales an actor from Transform A to Transform B together.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Exec | Exec |  |
| Target | Actor Reference | Actor to move. Left unconnected the pin shows **Self** and moves the actor running the graph. If a connected reference is empty or destroyed, the tween does not start. |
| A | Transform | Defaults to no offset, no rotation and a scale of 1. |
| B | Transform | Defaults to no offset, no rotation and a scale of 1. |
| Duration | Float | Seconds the tween takes, in game time. Defaults to 2; 0 or less writes B immediately. With a value that is not a number the tween does not start, with a warning. |
| Curve | EasingCurve | Easing shape, Linear by default. Back and Elastic curves can overshoot A and B. |
| Space | TweenSpace | Local (default) is relative to the parent; World uses world coordinates and follows a moving parent. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Out | Exec | Runs at once, while the tween runs on. |
| Completed | Exec | Runs once, when the tween is over: **B** is written, something ended it before, or it could not start ([Notes](#notes)). |

## Notes

- Writes A when it starts, runs **Out**, interpolates to B, and runs **Completed** once B is written. At a **Duration** of 0 or less it writes B, then runs **Out**, and **Completed** in the next frame.
- When the tween cannot start, **Out** runs all the same, and **Completed** in the next frame. It cannot when **A** or **B** holds a value that is not a finite number, with a warning.
- It claims position, rotation and scale together, so it also ends separate tweens of any of them.
- A new tween on the same property ends the running one where it is, and so does the end of its target. **Completed** of the one that ended still runs, in the next frame. Two graphs that each start such a tween again from **Completed** therefore take turns, one each frame, and neither gets to B.
- **Completed** never runs once the object that runs this graph is destroyed or its Scene is left, nor after the game ends.
- On an object it cannot change, such as one of another kind, the tween does not start either, with a warning in the **Output Log** naming the object.
- Latent: the tween runs on without pausing the rest of the game. With **Completed** connected, a loop around the node starts its next pass once the tween is over, and what calls a Function goes on once the tween is over when the Function ends after **Completed**; from **Out** it returns at once. With nothing on **Completed**, neither waits.
