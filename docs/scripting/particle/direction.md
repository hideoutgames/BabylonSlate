---
node: input.contextual.direction
---

# Direction

Returns the current velocity of the particle in centimetres per second.

## Outputs

| Pin | Type |
| --- | --- |
| Direction | Vector3 |

## Notes

- In a **Local** Space Particle System it is along the emitter's axes, which turn with the actor.
- Reads the particle being processed, so it gives no value in **Emit Rate**.
