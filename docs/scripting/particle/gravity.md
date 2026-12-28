---
node: force.gravity
---

# Gravity

Accelerates every particle by changing its direction each frame.

## Inputs

| Pin | Type | Default | Description |
| --- | --- | --- | --- |
| Particle | Particle |  |  |
| Acceleration | Vector3 (cm/s²) | (0, -981, 0) | Acceleration in centimetres per second squared. The default, 9.81 m/s², points straight down. |

## Outputs

| Pin | Type |
| --- | --- |
| Particle | Particle |

## Notes

- In a **Local** Space Particle System it is along the emitter's axes, which turn with the actor.
- It changes velocity only, so the chain also needs [**Apply Velocity**](apply-velocity.md) to move particles.
