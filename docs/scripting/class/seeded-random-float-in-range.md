---
node: random.seededFloatInRange
---

# Seeded Random Float in Range

Returns a random number from **Min** up to, but not including, **Max**.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Seed | Seed | A Seed variable. Its Step moves on by the values drawn. |
| Min | Float | The lower end of the range. |
| Max | Float | The upper end of the range. Defaults to 1. |

## Outputs

| Pin | Type |
| --- | --- |
| Value | Float |

## Notes

- Draws from **Seed** instead of the global seed, so the same Seed and Step give the same result on every device. [Random Float in Range](random-float-in-range.md) draws from the global seed.
- **Seed** is a [reference pin](../pin-types.md#reference-pins): connect a Seed variable, not a value.
- Takes one step. Each step adds 1 to the Seed variable's **Step**.
- If **Min** is greater than **Max**, the two are swapped.
- To use a Range value, break it and connect its **Min** and **Max**; see [Curves and ranges](../curves-and-ranges.md).
