---
node: update.direction
---

# Update Direction

Sets the velocity of every particle each frame.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Particle | Particle |  |
| Direction | Vector3 | Velocity in centimetres per second. |

## Outputs

| Pin | Type |
| --- | --- |
| Particle | Particle |

## Notes

- In a **Local** Space Particle System it is along the emitter's axes, which turn with the actor.
- Pair it with [**Apply Velocity**](apply-velocity.md), which moves particles along their direction.
