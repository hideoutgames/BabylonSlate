---
node: flow.event.tick
---

# Event Tick

Runs once on every frame, or once every **Tick Interval**, giving the time since the previous tick.

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Out | Exec |  |
| Delta Seconds | Float | Time since the previous tick, in seconds, scaled by time dilation. It varies with the frame rate. |

## Notes

- The game runs one tick per displayed frame, so at 120 frames a second **Event Tick** runs twice as often as at 60, each time with half the **Delta Seconds**. Multiply speeds, rates and timers by **Delta Seconds** so the game behaves the same at any frame rate.
- A long frame counts as at most **Max Physics Steps Per Frame** physics steps (four, about 67 ms at the default 60 Hz **Physics Rate**; see [Physics steps and frames](../../physics/index.md#physics-steps-and-frames)); the rest of the time is skipped, so the game slows down instead of jumping ahead.
- Physics steps at a fixed rate inside the frames, so a frame can run several physics steps or none. See [Physics](../../physics/index.md).
- For springs, hover forces and vehicles, whose forces depend on where a body is or how fast it moves, use [**Event Physics Tick**](event-physics-tick.md), which runs before every physics step with the step's length. A force like that in **Event Tick** acts once per frame, so the body behaves differently at different frame rates.
- Set **Event Tick** to Disabled in **Actor Defaults** to stop it for an actor; components keep ticking.
- While the game is paused by [**Set Game Paused**](set-game-paused.md), it runs only for actors and Game Instances with **Tick On Pause**, and for actors in a Scene Layer with **Tick On Pause**.
- Every tick runs the graph, even while an earlier tick's run still waits on a latent node such as [**Delay**](delay.md). Each run waits on its own, so a Delay here continues once for every tick that reached it.
- Also available in Game Instance and subsystem classes, and in Object classes that implement the **Tickable Object** interface; see [Objects and lifetime](../object-lifetime.md#tick).

## Tick Interval

Set **Tick Interval** in a class's **Actor Defaults** to run its actors' **Event Tick** less often, for actors that do not need to react on every frame. A child class inherits it until it sets its own.

- The interval is in seconds; 0, the default, ticks every frame. **Event Tick** runs on the first frame at or past each interval, so an interval shorter than one frame ticks every frame.
- Each tick is due a whole interval after the previous one was due, not after the frame it ran on, so a frame that lands late does not delay the next tick: over time the actor ticks once per interval at any frame rate. A frame that spans several intervals ticks once.
- **Delta Seconds** is the time since the actor's previous **Event Tick** (for its first, since it spawned), and [**Get Delta Seconds**](get-delta-seconds.md) returns the same value while the tick runs. The values add up to the time that passed, so scale movement and timers by it as usual.
- Actors of one class take turns: each actor's ticks are offset by a share of the interval set by the order the actors spawned, so they spread over the interval instead of all landing on the same frame, the same way in every run. An actor keeps its offset when others are destroyed, and its first tick comes within one interval of its spawn.
- The interval counts game time, like **Delta Seconds**: time dilation stretches it, and while the game is paused an actor without **Tick On Pause** counts no time.
- A new interval takes effect from the next frame, for example when you change **Tick Interval** in the **Inspector** of a running actor while you Simulate. The actor keeps its current wait unless the new interval is shorter; changing it from 0 starts a new interval.
- Input events still run on every frame, so the actor sees every press and release.
- Components, physics, movement and animation keep updating every frame.
- Nodes that act for one frame, such as [**Add Force**](add-force.md), **Add Torque** and **Add Movement Input**, act only on the frames that tick. **Add Force** applies the push for the whole interval at once, and **Add Movement Input** steers the actor only until the next frame. Keep smoothing, forces and movement on actors that tick every frame.
