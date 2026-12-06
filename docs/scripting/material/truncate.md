---
node: math.truncate
---

# Truncate

Removes the part of the input after the decimal point, rounding toward zero.

## Inputs

| Pin | Type | Default |
| --- | --- | --- |
| Value | Any | 0 |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Any |

## Notes

- Accepts a Float, Vector2, Vector3 or Color, and works on each component.
- Positive and negative values both move toward zero: 2.7 becomes 2, -2.7 becomes -2 and -0.5 becomes 0. [**Floor**](floor.md) rounds down instead, so it turns -2.7 into -3.
