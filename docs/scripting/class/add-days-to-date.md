---
node: time.addDaysToDate
---

# Add Days to Date

Returns the calendar date a number of days after, or before, a date.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Date | Date | The date to start from. |
| Days | Integer | Whole days to add; negative goes back. Defaults to 1. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Out | Date | The new date, with its Day of Week and Day of Year. |

## Notes

- Counts calendar days, with leap years: 2 days after 28 February 2024 is 1 March 2024.
- Only **Year**, **Month** and **Day** of **Date** are read. They carry over like a calendar, so Month 13 is January of the next year and Day 0 the last day of the month before.
- A **Date** that was never set reads as 1 January 1970.
- No time zone is involved: the result is the same date wherever the game runs.
