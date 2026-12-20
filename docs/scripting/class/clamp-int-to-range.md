---
node: range.clampInt
---

# Clamp Int to Range

Returns **Value** limited to **Min** and **Max**.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Value | Integer |  |
| Min | Integer | The lower end of the range. |
| Max | Integer | The upper end of the range. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Out | Integer |  |

## Notes

- A value inside the range is returned unchanged.
- If **Min** is greater than **Max**, the two are swapped.
- To use a Range value, break it and connect its **Min** and **Max**; see [Curves and ranges](../curves-and-ranges.md).
