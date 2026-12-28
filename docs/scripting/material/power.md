---
node: math.pow
---

# Power

Raises a base to the power of an exponent.

## Inputs

| Pin | Type | Default |
| --- | --- | --- |
| Base | Any | 0 |
| Exponent | Any | 1 |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Any |

## Notes

- Accepts any number. Inputs of different types are fitted to the widest one first: a Float fills every component, and a Vector2 beside a Vector3 gets a Z of 0 ([pin types](../../assets/material.md#pin-types)).
- Works on each component.
- A negative **Base** counts as 0. To square a value that can be negative, [**Multiply**](multiply.md) it by itself.
- A **Base** of 0 with an **Exponent** of 0 or below gives an invalid result.
