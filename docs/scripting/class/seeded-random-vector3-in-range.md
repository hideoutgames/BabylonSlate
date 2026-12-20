---
node: random.seededVectorInRange
---

# Seeded Random Vector3 in Range

Returns a random vector between **Min** and **Max**, with each axis drawn on its own.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Seed | Seed | A Seed variable. Its Step moves on by the values drawn. |
| Min | Vector3 | The lower end of the range. |
| Max | Vector3 | The upper end of the range. |

## Outputs

| Pin | Type |
| --- | --- |
| Value | Vector3 |

## Notes

- Draws from **Seed** instead of the global seed, so the same Seed and Step give the same result on every device. [Random Vector3 in Range](random-vector3-in-range.md) draws from the global seed.
- **Seed** is a [reference pin](../pin-types.md#reference-pins): connect a Seed variable, not a value.
- Takes three steps, X, Y then Z. Each step adds 1 to the Seed variable's **Step**.
- To use a Range value, break it and connect its **Min** and **Max**; see [Curves and ranges](../curves-and-ranges.md).
