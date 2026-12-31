---
node: physics.addForce
---

# Add Force

Pushes an actor's Rigid Body for one frame.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Target | Actor Reference | Left unconnected the pin shows **Self** and uses the actor running the graph. |
| Force | Vector3 | The push in world directions. Its length is the strength. |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- The push is **Force** multiplied by the frame's delta seconds, so calling the node every frame accelerates the body steadily whatever the frame rate. For one instant push, use [**Add Impulse**](add-impulse.md).
- A steady push, such as thrust or wind, works from [**Event Tick**](event-tick.md). A force that depends on the body's position or speed, such as a spring, a hover force or drag, belongs in [**Event Physics Tick**](event-physics-tick.md): there the push lasts one physics step instead of one frame, and it acts on every step with the body where that step starts, so the result is the same at any frame rate.
- From the **Event Tick** of an actor with a [**Tick Interval**](event-tick.md#tick-interval), the delta seconds cover the whole interval, so the push for the interval lands on one step.
- In [**Event Begin Play**](event-begin-play.md) of a placed actor it does nothing, because no frame has run yet; use [**Add Impulse**](add-impulse.md) there.
- A heavier body (a larger **Mass**) speeds up less from the same force.
- In a 3D scene a push that would speed the body up by less than about 30 units per second every second may not set it moving: very slow bodies [come to rest by themselves](../../components/rigid-body.md#notes).
- Nothing happens unless the actor has a Rigid Body whose motion type is Dynamic.
- On a Static or Kinematic Rigid Body the node does nothing, and the first time it runs on each actor Play warns once, naming the node and the actor, in the **Output Log** and the **Preview Session Report**. A Kinematic body moves only where its location is set.
