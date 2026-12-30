---
node: flow.event.movementJumped
---

# Event On Movement Jumped

Runs when the actor's Movement component starts a jump.

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Out | Exec |  |
| Velocity | Vector3 | World velocity in units per second at the moment the event ran. |
| Speed | Float | Speed in units per second: horizontal, or in every direction when Movement has no gravity. |

## Notes

- Fires on the step the jump is applied. It never fires without gravity, where Jump does nothing. A jump from the ground also runs [**Event On Movement Left Ground**](event-on-movement-left-ground.md), right after this event. A jump during **Coyote Time** runs only this one, since the actor has already left the ground.
- Belongs to a **Movement** component on an Actor.
