---
node: range.isIntInRange
---

# Is Int in Range

Returns true when **Value** lies between **Min** and **Max**.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Value | Integer |  |
| Min | Integer | The lower end of the range. |
| Max | Integer | The upper end of the range. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Out | Boolean |  |

## Notes

- Both **Min** and **Max** count as inside the range.
- If **Min** is greater than **Max**, the two are swapped.
- To use a Range value, break it and connect its **Min** and **Max**; see [Curves and ranges](../curves-and-ranges.md).
