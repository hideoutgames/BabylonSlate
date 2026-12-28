---
node: particle.create
---

# Create Particle

Starts the Particle chain and sets each new particle's speed, lifetime, color, size and angle.

## Inputs

| Pin | Type | Default | Description |
| --- | --- | --- | --- |
| Emit Power | Float (cm/s) | 100 | Launch speed in centimetres per second. It scales the direction the Shape picks. |
| Lifetime | Float (s) | 1 | How long each particle lives, in seconds. Values below 0.01 are raised to 0.01. |
| Color | Color | (1, 1, 1, 1) | Starting color. A later [**Update Color**](update-color.md) replaces it unless its input reads [**Initial Color**](initial-color.md) or [**Particle Color**](particle-color.md). |
| Dead Color | Color | (0, 0, 0, 0) | The color that [**Fade to Dead Color**](fade-to-dead-color.md) blends each particle towards over its life. |
| Size | Float | 100 | Starting size, in centimetres. Values below 0 count as 0. A particle is drawn at **Size** multiplied by **Scale**. |
| Scale | Vector2 | (1, 1) | Width and height multipliers applied to **Size**. |
| Angle (Degrees) | Float (°) | 0 | Starting rotation in degrees. With **Angle Unit** set to **Radians** the pin reads **Angle (Radians)** and takes radians. |

## Outputs

| Pin | Type |
| --- | --- |
| Particle | Particle |

## Settings

| Setting | Description |
| --- | --- |
| Angle Unit | Whether **Angle** is in **Degrees** or **Radians**. New nodes use **Degrees**; a saved node without the setting reads **Radians**. Switching converts the value you entered. |

## Notes

- Its inputs are read once for each new particle: **Lifetime** and **Emit Power** before the Shape sets the particle's position and direction, the others after.
- Wire its **Particle** output into a Shape, then any Update nodes, then [**Emitter Output**](emitter-output.md).
