---
node: math.shiftLeft
---

# Shift Left

Moves an integer's bits toward the high end.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Value | Int |  |
| Shift | Int | Defaults to 1. |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Int |

## Notes

- Each place doubles the value: 3 shifted by 2 is 12.
- It works on 32 bits: a value outside -2147483648 to 2147483647 keeps only its low 32 bits.
- **Shift** counts from 0 to 31 places. 32 starts over at 0, so a shift of 32 leaves the value as it is and 33 moves it by 1. A negative **Shift** starts over at the other end: -1 is 31.
