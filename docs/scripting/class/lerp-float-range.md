---
node: range.lerpFloat
---

# Lerp Float Range

Returns the value at **Alpha** between **Min** and **Max**.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Min | Float | The lower end of the range. |
| Max | Float | The upper end of the range. |
| Alpha | Float | 0 returns **Min** and 1 returns **Max**. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Value | Float |  |

## Notes

- **Alpha** is not clamped: values below 0 or above 1 continue past the ends.
- If **Min** is greater than **Max**, the two are swapped.
- To use a Range value, break it and connect its **Min** and **Max**; see [Curves and ranges](../curves-and-ranges.md).
