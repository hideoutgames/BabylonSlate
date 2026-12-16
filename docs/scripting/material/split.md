---
node: vector.split
---

# Split

Splits a vector, such as a Vector2, Vector3 or RGBA colour, into separate Float components.

## Inputs

| Pin | Type | Default | Description |
| --- | --- | --- | --- |
| Value | Vector4 | (0, 0, 0, 0) | A Float, Vector2, Vector3 or Vector4. |

## Outputs

| Pin | Type |
| --- | --- |
| X | Float |
| Y | Float |
| Z | Float |
| W | Float |

## Notes

- A narrower value is widened first: a missing Z reads as 0 and a missing W as 1, so a Vector2 gives Z 0 and W 1, and a Vector3 gives W 1. A Float fills all four.
- For an RGBA colour, X, Y, Z and W are red, green, blue and alpha.
