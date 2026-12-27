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
- Placed actors run it before their first [**Event Tick**](event-tick.md). [**Get Delta Seconds**](get-delta-seconds.md) returns 0 there, because no frame has run yet.
- Not available in Game Instance or subsystem classes; use [**Event On Init**](event-on-init.md) there.
