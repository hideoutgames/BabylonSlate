---
node: flow.event.movementLanded
---

# Event On Movement Landed

Runs when the actor's Movement component touches the ground after being airborne.

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Out | Exec |  |
| Velocity | Vector3 | World velocity in units per second at the moment the event ran. |
| Speed | Float | Speed in units per second: horizontal, or in every direction when Movement has no gravity. |

## Notes

- Fires on the step the actor is grounded again.
- Belongs to a **Movement** component on an Actor.
