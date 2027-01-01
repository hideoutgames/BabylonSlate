---
node: math.divide
---

# Divide

Divides one value by another, component by component.

## Inputs

| Pin | Type | Default |
| --- | --- | --- |
| A | Any | 0 |
| B | Any | 1 |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Any |

## Notes

- Accepts any number. Inputs of different types are fitted to the widest one first: a Float fills every component, and a Vector2 beside a Vector3 gets a Z of 0 ([pin types](../../assets/material.md#pin-types)).
- A divisor nearer to 0 than 0.00001 counts as 0.00001, or as -0.00001 when it is negative. So dividing by 0 gives a very large value, and 0 / 0 gives 0.
