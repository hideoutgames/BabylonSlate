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
- An actor's components run it first, in their order, then the actor, and only then the next actor of the scene. So in an actor's Begin Play its components are ready to use, while a component cannot rely on what its actor sets up there: it reads the actor's variables at their defaults, or at the values the scene or the spawn gives them. It is the same when the game starts, after [Change Scene](change-scene.md), for a level that streams in, and for a spawned actor.
- The actor does not wait for a [**Delay**](delay.md) in the Begin Play of its component: its own Begin Play runs at once, and the component goes on later, after it.
- Sounds and effects that play on start have begun before the first Begin Play of their actor, so a component can stop one there.
- A component that destroys its actor there ends it: the other components and the actor do not begin play, and do not run [**Event On Actor Destroyed**](event-on-actor-destroyed.md).
- An actor attached to another is an actor of its own: it runs after the components and the Begin Play of each actor before it.
- An actor that [**Load Game**](load-game.md) makes runs it with its saved values, which are put back after it ([Begin Play after a load](../save-games.md#begin-play-after-a-load)). **Begin Play on Load** in the Actor Defaults of its class turns that off, and likewise for a streamed Scene that comes back with [**Persistent State**](../../scenes/streaming.md#keep-a-scene-as-it-was).
- A component added while the game runs begins play as it is added.
- Placed actors run it before their first [**Event Tick**](event-tick.md). [**Get Delta Seconds**](get-delta-seconds.md) returns 0 there, because no frame has run yet.
- Not available in Game Instance or subsystem classes; use [**Event On Init**](event-on-init.md) there.
