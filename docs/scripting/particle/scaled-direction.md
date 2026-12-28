---
node: input.contextual.scaledDirection
---

# Scaled Direction

Returns the particle's direction multiplied by the seconds simulated this frame.

## Outputs

| Pin | Type |
| --- | --- |
| Scaled Direction | Vector3 |

## Notes

- In a **World** Space Particle System, adding it to [**Position**](position.md) gives the particle's position after this frame's movement.
- In a **Local** Space Particle System it is along the emitter's axes, which turn with the actor.
- Reads the particle being processed, so it gives no value in **Emit Rate**.
