---
node: flow.event.portalActorTraveled
---

# Event On Actor Traveled

Runs when an actor goes into this actor's Portal and out of the one it links to.

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Out | Exec |  |
| Actor | Actor | The actor that went through. |
| Exit Portal | Portal Component | The Portal it came out of. |
| Yaw Change | Float | How far its heading turned, in degrees from -180 to 180. |

## Notes

- Runs on the Portal the actor went into, not on the one it came out of.
- Belongs to a [Portal](../../components/portal.md) component on an Actor.
- The actor itself gets [Event On Portal Traveled](event-on-portal-traveled.md).
