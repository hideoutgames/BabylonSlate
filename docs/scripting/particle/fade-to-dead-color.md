---
node: update.basicColor
---

# Fade to Dead Color

Blends each particle from its color to its dead color over its lifetime.

## Inputs

| Pin | Type |
| --- | --- |
| Particle | Particle |

## Outputs

| Pin | Type |
| --- | --- |
| Particle | Particle |

## Notes

- Set the two colors with [**Color**](color.md) and [**Dead Color**](dead-color.md) on [**Create Particle**](create-particle.md).
- An [**Update Color**](update-color.md) placed after it replaces the faded color.
