---
node: math.clamp
---

# Clamp

Limits a value so that it stays between a minimum and a maximum.

## Inputs

| Pin | Type | Default |
| --- | --- | --- |
| Value | Any | 0 |
| Min | Any | 0 |
| Max | Any | 1 |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Any |

## Notes

- Accepts any number. Inputs of different types are fitted to the widest one first: a Float fills every component, and a Vector2 beside a Vector3 gets a Z of 0 ([pin types](../../assets/material.md#pin-types)).
- Works on each component. A Float **Min** or **Max** limits every component of a vector.
