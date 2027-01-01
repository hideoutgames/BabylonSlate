---
node: logic.if
---

# If

Compares A and B, and returns the value given for greater, equal or less.

## Inputs

| Pin | Type | Default | Description |
| --- | --- | --- | --- |
| A | Float | 0 |  |
| B | Float | 0 |  |
| A > B | Any | 0 | Returned when A is greater than B. |
| A = B | Any |  | Returned when A and B are equal. Unwired, equal values return **A > B**. |
| A < B | Any | 0 | Returned when A is less than B. |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Any |

## Notes

- With **A = B** wired, A and B count as equal when they are at most 0.00001 apart. Without it, only equal values do.
- All three values are worked out for every pixel, and one is kept.
- To choose by a mask, use [**Select**](select.md).
