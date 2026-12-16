---
node: range.clampVector
---

# Clamp Vector3 To Range

Returns **Value** limited to **Min** and **Max**, axis by axis.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Value | Vector3 |  |
| Min | Vector3 | The lower end of the range. |
| Max | Vector3 | The upper end of the range. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Out | Vector3 |  |

## Notes

- A value inside the range is returned unchanged.
- If **Min** is greater than **Max** on an axis, the two are swapped for that axis.
- To use a Range value, break it and connect its **Min** and **Max**; see [Curves and ranges](../curves-and-ranges.md).
