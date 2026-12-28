---
node: math.smoothstep
---

# Smooth Step

Returns 0 below the first edge, 1 above the second, and a smooth curve in between.

## Inputs

| Pin | Type | Default |
| --- | --- | --- |
| Value | Any | 0 |
| Edge A | Float | 0 |
| Edge B | Float | 1 |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Any |

## Notes

- Accepts a Float, Vector2 or Vector3, but not a Color.
- With **Edge A** equal to **Edge B** a value on the edge gives an invalid result: use [**Step**](step.md) for a hard edge.
- Use it to ease a value in or out instead of changing it in a straight line.
