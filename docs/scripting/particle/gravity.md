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

## Settings

| Setting | Description |
| --- | --- |
| Local Gravity | Off (default): Acceleration is along the world's axes in either Space, so particles keep falling down as the actor turns. On: in a **Local** Space Particle System it is along the emitter's axes, which turn with the actor. It changes nothing in **World** Space. |

## Notes

- It changes velocity only, so the chain also needs [**Apply Velocity**](apply-velocity.md) to move particles.
