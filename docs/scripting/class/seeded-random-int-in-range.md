---
node: random.seededIntInRange
---

# Seeded Random Int in Range

Returns a random whole number from **Min** to **Max**.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Seed | Seed | A Seed variable. Its Step moves on by the values drawn. |
| Min | Int | The lower end of the range. |
| Max | Int | The upper end of the range. Defaults to 1. |

## Outputs

| Pin | Type |
| --- | --- |
| Value | Int |

## Notes

- Draws from **Seed** instead of the global seed, so the same Seed and Step give the same result on every device. [Random Int in Range](random-int-in-range.md) draws from the global seed.
- **Seed** is a [reference pin](../pin-types.md#reference-pins): connect a Seed variable, not a value.
- Takes one step, or none when **Min** equals **Max**. Each step adds 1 to the Seed variable's **Step**.
- Both **Min** and **Max** can be returned.
- If **Min** is greater than **Max**, the two are swapped.
- To use a Range value, break it and connect its **Min** and **Max**; see [Curves and ranges](../curves-and-ranges.md).
