---
node: range.randomInt
---

# Random Int in Range

Returns a random whole number from **Min** to **Max**.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Min | Integer | The lower end of the range. |
| Max | Integer | The upper end of the range. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Value | Integer |  |

## Notes

- Both **Min** and **Max** can be returned.
- Draws from the global seed, which each Play session starts afresh; see [Random numbers](../random-numbers.md).
- [Seeded Random Int in Range](seeded-random-int-in-range.md) draws from a Seed variable instead.
- If **Min** is greater than **Max**, the two are swapped.
- To use a Range value, break it and connect its **Min** and **Max**; see [Curves and ranges](../curves-and-ranges.md).
