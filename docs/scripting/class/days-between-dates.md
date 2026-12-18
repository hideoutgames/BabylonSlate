---
node: time.daysBetweenDates
---

# Days Between Dates

Returns how many calendar days lie from one date to another.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| From | Date |  |
| To | Date |  |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Days | Integer | The whole days from **From** to **To**: negative when **To** is earlier, 0 on the same day. |

## Notes

- From 1 January 2024 to 1 January 2025 is 366 days.
- Only **Year**, **Month** and **Day** are read, as [Add Days To Date](add-days-to-date.md) reads them, and a date that was never set reads as 1 January 1970.
