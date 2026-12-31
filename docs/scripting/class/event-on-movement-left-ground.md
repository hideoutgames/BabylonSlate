---
node: flow.event.movementLeftGround
---

# Event On Movement Left Ground

Runs when the actor's Movement component stops being on the ground.

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Out | Exec |  |
| Velocity | Vector3 | World velocity in units per second at the moment the event ran. |
| Speed | Float | Speed in units per second: horizontal, or in every direction when Movement has no gravity. |

## Notes

- Fires when the actor walks off an edge or jumps, when a script launches it or places it in the air, or when its gravity turns off while it stands (Gravity Scale 0).
- Belongs to a **Movement** component on an Actor.
