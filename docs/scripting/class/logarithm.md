---
node: math.logarithm
---

# Logarithm

Returns the logarithm of a number to a chosen base.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Value | Float |  |
| Base | Float | Defaults to 10. |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Float |

## Notes

- Returns 0 when **Value** or **Base** is 0 or below, or **Base** is 1.
- An exact power of **Base** gives an exact result: 1000 to base 10 gives 3, and 243 to base 3 gives 5.
