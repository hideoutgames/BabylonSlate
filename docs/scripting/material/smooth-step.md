---
node: math.smoothstep
---

# Smooth Step

Returns 0 below the first edge, 1 above the second, and a smooth curve in between.

## Inputs

| Pin | Type | Default |
| --- | --- | --- |
| Edge A | Any | 0 |
| Edge B | Any | 1 |
| Value | Any | 0 |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Any |

## Notes

- Accepts any number. Inputs of different types are fitted to the widest one first: a Float fills every component, and a Vector2 beside a Vector3 gets a Z of 0 ([pin types](../../assets/material.md#pin-types)).
- Works on each component.
- Edge A must be below Edge B. With equal edges the result is undefined: use [**Step**](step.md) for a hard edge.
- Use it to ease a value in or out instead of changing it in a straight line.
