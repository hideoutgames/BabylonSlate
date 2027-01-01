---
node: flow.event.stateRestored
---

# Event On State Restored

Runs when a streamed Scene with Persistent State has loaded again and everything in it is as it was.

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- Runs on every actor of the streamed Scene and on its [Scene Script](../scene-scripts.md), after their [**Event Begin Play**](event-begin-play.md) and before the Scene is shown. [**Event On Streamed Scene Loaded**](event-on-streamed-scene-loaded.md) follows.
- Use it for what does not come back by itself: start a Delay, a tween or a sound again, or play the pose of an open door.
- It does not run the first time the Scene loads, nor when nothing was kept of it.
- [**Is Loading**](is-loading.md) runs **True** in it.
- A [Code](../code.md) asset whose Parent is an Actor writes it as a `stateRestored()` method. Components do not have it.
- See [Keep a scene as it was](../../scenes/streaming.md#keep-a-scene-as-it-was).
