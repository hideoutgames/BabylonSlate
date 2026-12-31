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

- Fires on the step the actor is grounded again. An actor placed on the ground also lands once, in the first moments of Play.
- **Velocity** is the one the actor goes on with. Without a Dynamic Rigid Body its Y is 0, so it does not tell how fast the actor fell. For fall damage, keep Movement's **Velocity** from [**Event Tick**](event-tick.md) while the actor is in the air.
- Belongs to a **Movement** component on an Actor.
