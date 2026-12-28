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
- Dividing by 0 gives an invalid result.
