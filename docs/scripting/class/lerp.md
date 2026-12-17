---
node: math.lerp
---

# Lerp

Blends from one value to another by an amount between 0 and 1.

## Inputs

| Pin | Type |
| --- | --- |
| A | Float |
| B | Float |
| Alpha | Float |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Float |

## Notes

- An **Alpha** of 0 returns **A**, 1 returns **B**, and values in between blend in a straight line.
- **A**, **B** and **Alpha** are Floats. To blend vectors, rotators or colors, use [Lerp Vector3](lerp-vector3.md), [Lerp Vector2](lerp-vector2.md), [Lerp Rotator](lerp-rotator.md) or [Lerp Color](lerp-color.md).
