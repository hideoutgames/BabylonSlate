---
node: range.randomFloat
---

# Random Float in Range

Returns a random number from **Min** up to, but not including, **Max**.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Min | Float | The lower end of the range. |
| Max | Float | The upper end of the range. Defaults to 1. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Value | Float |  |

## Notes

- Draws from the global seed, which each Play session starts afresh; see [Random numbers](../random-numbers.md).
- [Seeded Random Float in Range](seeded-random-float-in-range.md) draws from a Seed variable instead.
- If **Min** is greater than **Max**, the two are swapped.
- To use a Range value, break it and connect its **Min** and **Max**; see [Curves and ranges](../curves-and-ranges.md).
