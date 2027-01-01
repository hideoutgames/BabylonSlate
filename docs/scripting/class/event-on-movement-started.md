---
node: flow.event.movementStarted
---

# Event On Movement Started

Runs when the actor's Movement component starts moving horizontally, or in any direction without gravity.

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Out | Exec |  |
| Velocity | Vector3 | World velocity in units per second at the moment the event ran. |
| Speed | Float | Speed in units per second: horizontal, or in every direction when Movement has no gravity. |

## Notes

- Fires when horizontal speed rises above 1 unit (1 cm) a second. Falling or rising alone does not count, except without gravity, where the speed includes vertical movement.
- Belongs to a **Movement** component on an Actor.
