---
node: range.clampInt
---

# Clamp Int to Range

Returns **Value** limited to **Min** and **Max**.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Value | Int |  |
| Min | Int | The lower end of the range. |
| Max | Int | The upper end of the range. Defaults to 1. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Out | Int |  |

## Notes

- A value inside the range is returned unchanged.
- If **Min** is greater than **Max**, the two are swapped.
- To use a Range value, break it and connect its **Min** and **Max**; see [Curves and ranges](../curves-and-ranges.md).
