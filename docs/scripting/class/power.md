---
node: math.power
---

# Power

Raises a base number to the power of an exponent.

## Inputs

| Pin | Type |
| --- | --- |
| Base | Float |
| Exp | Float |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Float |

## Notes

- A negative base with a fractional exponent has no real result and gives 0, as does 0 raised to a negative exponent.
- A result too large for a Float, such as 10 to the power 400, is infinity, as it is for [Exp](exp.md) and [Multiply](multiply.md).
