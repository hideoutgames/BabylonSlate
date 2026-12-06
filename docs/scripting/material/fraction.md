---
node: math.fract
---

# Fraction

Returns the input minus the largest whole number at or below it, so the result is always from 0 up to, but not including, 1.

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
- Negative values count up from the whole number below, so -1.25 becomes 0.75. Use [**Truncate**](truncate.md) and Subtract for a fraction that keeps the sign.
