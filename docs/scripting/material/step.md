---
node: math.step
---

# Step

Returns 0 when a value is below an edge, and 1 otherwise.

## Inputs

| Pin | Type | Default |
| --- | --- | --- |
| Edge | Any | 0 |
| Value | Any | 0 |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Any |

## Notes

- Accepts any number. Inputs of different types are fitted to the widest one first: a Float fills every component, and a Vector2 beside a Vector3 gets a Z of 0 ([pin types](../../assets/material.md#pin-types)).
- Works on each component.
