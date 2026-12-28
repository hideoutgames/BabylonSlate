---
node: range.lerpFloat
---

# Lerp Float Range

Returns the value at **Alpha** between **Min** and **Max**.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Min | Float | The value at **Alpha** 0. |
| Max | Float | The value at **Alpha** 1. Defaults to 1. |
| Alpha | Float | 0 returns **Min** and 1 returns **Max**. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Value | Float |  |

## Notes

- **Alpha** is not clamped: values below 0 or above 1 continue past the ends.
- A **Min** greater than **Max** is not swapped: the result runs from **Min** at **Alpha** 0 down to **Max** at 1.
- To use a Range value, break it and connect its **Min** and **Max**; see [Curves and ranges](../curves-and-ranges.md).
