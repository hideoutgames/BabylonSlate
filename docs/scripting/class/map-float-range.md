---
node: range.mapFloat
---

# Map Float Range

Maps **Value** from **In Min** – **In Max** to **Out Min** – **Out Max**.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Value | Float |  |
| In Min | Float | Where the range **Value** is measured in starts. |
| In Max | Float | Where the range **Value** is measured in ends. Defaults to 1. |
| Out Min | Float | Where the range to map into starts: the result for a value at **In Min**. |
| Out Max | Float | Where the range to map into ends: the result for a value at **In Max**. Defaults to 1. |
| Clamp | Bool | When on, the result stays between **Out Min** and **Out Max**. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Out | Float |  |

## Notes

- A value at **In Min** returns **Out Min**, and a value at **In Max** returns **Out Max**.
- If **In Min** equals **In Max**, the result is **Out Min**.
- Either pair can run backwards: with **Out Min** 1 and **Out Max** 0, a value at **In Max** returns 0. Mapping health 0 to 100 onto opacity 1 to 0 makes a full-health object see-through.
- Both pairs start at 0 and 1.
- To use a Range value, break it and connect its **Min** and **Max**; see [Curves and ranges](../curves-and-ranges.md).
