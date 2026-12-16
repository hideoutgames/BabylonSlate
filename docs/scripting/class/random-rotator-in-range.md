---
node: range.randomRotator
---

# Random Rotator In Range

Returns a random rotator between **Min** and **Max**, with each axis drawn on its own.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Min | Rotator | The lower end of the range. |
| Max | Rotator | The upper end of the range. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Value | Rotator |  |

## Notes

- Each axis is drawn from its **Min** up to, but not including, its **Max**, in Pitch, Yaw, Roll order.
- Draws from the global seed, which each Play session starts afresh; see [Random numbers](../random-numbers.md).
- [Seeded Random Rotator In Range](seeded-random-rotator-in-range.md) draws from a Seed variable instead.
- If **Min** is greater than **Max**, the two are swapped.
- To use a Range value, break it and connect its **Min** and **Max**; see [Curves and ranges](../curves-and-ranges.md).
