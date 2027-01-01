---
node: flow.event.beginPlay
---

# Event Begin Play

Runs once when an actor or one of its components starts playing.

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- Placed actors run it when the scene starts; spawned actors run it as they appear.
- An actor's components run it first, in their order, then the actor, and only then the next actor of the scene. So in an actor's Begin Play its components are ready to use, while a component cannot rely on what its actor sets up there. It is the same when the game starts, after [Change Scene](change-scene.md), for a level that streams in, and for a spawned actor.
- An actor attached to another is an actor of its own: it runs after the components and the Begin Play of each actor before it.
- A component added while the game runs begins play as it is added.
- Placed actors run it before their first [**Event Tick**](event-tick.md). [**Get Delta Seconds**](get-delta-seconds.md) returns 0 there, because no frame has run yet.
- Not available in Game Instance or subsystem classes; use [**Event On Init**](event-on-init.md) there.
