---
node: range.randomVector2
---

# Random Vector2 in Range

Returns a random Vector2 between **Min** and **Max**, with each axis drawn on its own.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Min | Vector2 | The lower end of the range. |
| Max | Vector2 | The upper end of the range. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Value | Vector2 |  |

## Notes

- Each axis is drawn from its **Min** up to, but not including, its **Max**, X first.
- Draws from the global seed, which each Play session starts afresh; see [Random numbers](../random-numbers.md).
- [Seeded Random Vector2 in Range](seeded-random-vector2-in-range.md) draws from a Seed variable instead.
- If **Min** is greater than **Max**, the two are swapped.
- To use a Range value, break it and connect its **Min** and **Max**; see [Curves and ranges](../curves-and-ranges.md).
