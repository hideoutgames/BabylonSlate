---
node: math.clamp
---

# Clamp

Limits a value so that it stays between a minimum and a maximum.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Value | Float |  |
| Min | Float | Defaults to 0. |
| Max | Float | Defaults to 1. |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Float |

## Notes

- Takes and returns a Float. For a whole number, use [Clamp Int](clamp-int.md).
- When **Min** is above **Max**, the result is **Max**.
