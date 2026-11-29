---
node: flow.event.tick
---

# Event Tick

Runs once on every frame, or every **Tick Interval**, giving the time since the previous tick.

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Out | Exec |  |
| Delta Seconds | Float | Time since the previous tick, in seconds, scaled by time dilation. It varies with the frame rate. |

## Notes

- The game runs one tick per displayed frame, so at 120 frames a second **Event Tick** runs twice as often as at 60, each time with half the **Delta Seconds**. Multiply speeds, rates and timers by **Delta Seconds** so the game behaves the same at any frame rate.
- A long frame counts as at most four physics steps (about 67 ms at the 60 Hz physics rate); the rest of the time is skipped, so the game slows down instead of jumping ahead.
- Physics steps at a fixed rate inside the frames, so a frame can run several physics steps or none. See [Physics](../../physics/index.md).
- Set **Event Tick** to Disabled in **Actor Defaults** to stop it for an actor; components keep ticking.
- While the game is paused by [**Set Game Paused**](set-game-paused.md), it runs only for actors and Game Instances with **Tick On Pause**, and for actors in a Scene Layer with **Tick On Pause**.
- Every tick runs the graph, even while an earlier tick's run still waits on a latent node such as [**Delay**](delay.md). Each run waits on its own, so a Delay here continues once for every tick that reached it.
- Also available in Game Instance and subsystem classes, and in Object classes that implement the **Tickable Object** interface; see [Objects and lifetime](../object-lifetime.md#tick).

## Tick Interval

Set **Tick Interval** in a class's **Actor Defaults** to run its actors' **Event Tick** less often, for actors that do not need to react on every frame. A child class inherits it until it sets its own.

- The interval is in seconds; 0, the default, ticks every frame. It rounds to a whole number of physics steps of real time, and an interval shorter than one step ticks every frame.
- **Delta Seconds** grows to the simulation time since the actor's previous **Event Tick**, and [**Get Delta Seconds**](get-delta-seconds.md) returns the same value while the tick runs. Scale movement and timers by it as usual.
- Actors of one class take turns: their ticks spread over the interval instead of all landing on the same frame. An actor's first tick comes within one interval of its spawn.
- The interval counts real time, so time dilation does not change how often the actor ticks; **Delta Seconds** still slows with it. While the game is paused, an actor without **Tick On Pause** counts no time.
- Input events still run on every frame, so the actor sees every press and release.
- Components, physics, movement and animation keep updating every frame.
- Nodes that act for one frame, such as [**Add Force**](add-force.md), **Add Torque** and **Add Movement Input**, act only on the frames that tick. **Add Force** applies the push for the whole interval at once, and **Add Movement Input** steers the actor only until the next frame. Keep smoothing, forces and movement on actors that tick every frame.
