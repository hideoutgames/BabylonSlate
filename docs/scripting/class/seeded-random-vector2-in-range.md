---
node: random.seededVector2InRange
---

# Seeded Random Vector2 In Range

Returns a random Vector2 between **Min** and **Max**, with each axis drawn on its own.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Seed | Seed | A Seed variable. Its Step moves on by the values drawn. |
| Min | Vector2 | The lower end of the range. |
| Max | Vector2 | The upper end of the range. |

## Outputs

| Pin | Type |
| --- | --- |
| Value | Vector2 |

## Notes

- Draws from **Seed** instead of the global seed, so the same Seed and Step give the same result on every device. [Random Vector2 In Range](random-vector2-in-range.md) draws from the global seed.
- **Seed** is a [reference pin](../pin-types.md#reference-pins): connect a Seed variable, not a value.
- Takes two steps, X then Y. Each step adds 1 to the Seed variable's **Step**.
- To use a Range value, break it and connect its **Min** and **Max**; see [Curves and ranges](../curves-and-ranges.md).
