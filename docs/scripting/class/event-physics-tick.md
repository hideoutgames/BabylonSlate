---
node: flow.event.physicsTick
---

# Event Physics Tick

Runs once before every physics step, giving the length of the step.

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Out | Exec |  |
| Delta Seconds | Float | The length of one physics step in seconds, scaled by time dilation: 1 ÷ **Physics Rate**, about 0.0167 at the default 60 Hz. It is the same on every run, whatever the frame rate. |

## Notes

- Physics steps at a fixed rate inside the frames, so this event runs as many times as the frame has steps: often twice in a frame at 30 frames a second, about every other frame at 120, and not at all in a frame that runs no step. See [Physics steps and frames](../../physics/index.md#physics-steps-and-frames).
- Use it for springs, hover forces, vehicles and other forces that depend on where a body is or how fast it moves. Each run sees the body where the last step left it, so the result is the same at any frame rate. The same force in [**Event Tick**](event-tick.md) acts once per frame on the displayed position, so it behaves differently at 30 and at 120 frames a second.
- Use **Event Tick** for everything else: reading input, moving the camera, animating materials and the user interface, and any work that should follow the display.
- [**Add Force**](add-force.md), [**Add Torque**](add-torque.md), [**Add Impulse**](add-impulse.md) and velocity changes made here act in the step that follows. **Add Force** and **Add Torque** push for the step's length here, not the frame's, so a force applied on every step adds up to the same push per second at any frame rate.
- [**Get Delta Seconds**](get-delta-seconds.md) returns the step length while this event runs.
- [**Get Actor Location**](get-actor-location.md) and the other transform nodes return where the last step left the actor, not the blended position the frame shows between two steps. For an actor with a Kinematic Rigid Body that **Event Tick** moved, the first run in a frame returns the place it was moved to, and the later runs where the last step took it on its way there.
- Moving an actor here with **Set Actor Location** or **Teleport** counts for the step that follows, and it is shown where you put it, as from any other event.
- Give Movement input in **Event Tick**: Movement takes one input per frame for all of that frame's steps, so **Add Movement Input** called here steers from the next frame.
- Available in Actor, component, Scene Script and Scene Layer Script classes. It is not in a new graph; add it from **Events +** or **Add Node**. A [Code](../code.md) asset whose Parent is an Actor or component writes it as a `physicsTick(deltaSeconds: number)` method. Classes without it cost nothing per step.
- Runs for an actor only while its **Event Tick** is enabled; components keep running. On each step it runs for actors in the order they spawned, each followed by its components, then for the Scene Script, then for the Scene Layer Scripts, the same way in every run.
- **Tick Interval** does not apply: the event runs on every step.
- It does not run while the game is paused by [**Set Game Paused**](set-game-paused.md), even for actors and Scene Layers with **Tick on Pause**, because physics does not step then.
- **Step** in the editor runs exactly one physics step, so this event runs exactly once.
