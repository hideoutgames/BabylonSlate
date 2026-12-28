---
node: flow.event.portalTraveled
---

# Event On Portal Traveled

Runs on an actor that went through a Portal, in the frame it came out.

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Out | Exec |  |
| Portal | Portal Component | The Portal it went into. |
| Exit Portal | Portal Component | The Portal it came out of. |
| Yaw Change | Float | How far its heading turned, in degrees from -180 to 180. |

## Notes

- The actor has already turned. Add **Yaw Change** to a heading the script keeps itself, such as a camera's yaw, or the next time it is applied turns the actor back.
- Actors attached to the one that went do not get the event.
- [Teleport](teleport.md) never runs it.
- The [Portal](../../components/portal.md) component's own actor gets [Event On Actor Traveled](event-on-actor-traveled.md).
