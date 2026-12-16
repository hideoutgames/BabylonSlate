---
node: range.mapFloat
---

# Map Float Range

Maps **Value** from **In Min** – **In Max** to **Out Min** – **Out Max**.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Value | Float |  |
| In Min | Float | The low end of the range **Value** is measured in. |
| In Max | Float | The high end of the range **Value** is measured in. |
| Out Min | Float | The low end of the range to map into. |
| Out Max | Float | The high end of the range to map into. |
| Clamp | Boolean | When on, the result stays between **Out Min** and **Out Max**. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Out | Float |  |

## Notes

- A value at **In Min** returns **Out Min**, and a value at **In Max** returns **Out Max**.
- If **In Min** equals **In Max**, the result is the lower of **Out Min** and **Out Max**.
- If a Min is greater than its Max, the two are swapped.
- Both pairs start at 0 and 1.
- To use a Range value, break it and connect its **Min** and **Max**; see [Curves and ranges](../curves-and-ranges.md).
