---
node: random.range
---

# Random

Returns a random value between a minimum and a maximum.

## Inputs

| Pin | Type | Default |
| --- | --- | --- |
| Min | Float | 0 |
| Max | Float | 1 |

## Outputs

| Pin | Type |
| --- | --- |
| Value | Float |

## Settings

| Setting | Description |
| --- | --- |
| Value Type | The type of **Min**, **Max** and **Value**: Float, Vector2, Vector3 or Color. The default is Float. |
| Lock Mode | Per Particle rolls once for each particle, which keeps the value for its whole life, in Update inputs too. Every Read rolls a new value each time it is read, so in an Update input it changes every frame. |

## Notes

- Each component of a vector or color is rolled separately.
- **Lock Mode** controls when a new value is rolled.
