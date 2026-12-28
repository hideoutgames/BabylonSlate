---
node: range.isFloatInRange
---

# Is Float in Range

Returns true when **Value** lies between **Min** and **Max**.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Value | Float |  |
| Min | Float | The lower end of the range. |
| Max | Float | The upper end of the range. Defaults to 1. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Out | Bool |  |

## Notes

- Both **Min** and **Max** count as inside the range.
- If **Min** is greater than **Max**, the two are swapped.
- To use a Range value, break it and connect its **Min** and **Max**; see [Curves and ranges](../curves-and-ranges.md).
