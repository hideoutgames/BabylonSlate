---
node: math.bitwiseNot
---

# Bitwise Not

Flips every bit of an integer.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Value | Int |  |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Int |

## Notes

- 0 returns -1.
- It works on 32 bits: a value outside -2147483648 to 2147483647 keeps only its low 32 bits.
