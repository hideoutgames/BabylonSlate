---
node: flow.event.movementStopped
---

# Event On Movement Stopped

Runs when the actor's Movement component stops moving horizontally, or in every direction without gravity.

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Out | Exec |  |
| Velocity | Vector3 | World velocity in units per second at the moment the event ran. |
| Speed | Float | Speed in units per second: horizontal, or in every direction when Movement has no gravity. |

## Notes

- Fires when horizontal speed falls back to 1 unit (1 cm) a second or below. Vertical movement is ignored, except without gravity, where the speed includes it.
- Also fires when a wall stops the actor while its input is held, and when Movement's **Enabled** is turned off while it moves.
- Belongs to a **Movement** component on an Actor.
