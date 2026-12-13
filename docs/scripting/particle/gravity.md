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

- It changes velocity only, so the chain also needs [**Apply Velocity**](apply-velocity.md) to move particles.
