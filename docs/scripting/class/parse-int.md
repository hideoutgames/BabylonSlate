---
node: string.parseInt
---

# Parse Int

Converts text such as 42 into an Int and reports whether it worked.

## Inputs

| Pin | Type |
| --- | --- |
| In | String |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Out | Int |  |
| Success | Bool | True when **In** is valid whole-number text. |

## Notes

- Accepts an optional minus sign followed by digits, ignoring spaces at either end.
- Decimals, letters, empty text and numbers too large for an Int (beyond 9007199254740991 either way) give 0 on **Out** and false on **Success**.
