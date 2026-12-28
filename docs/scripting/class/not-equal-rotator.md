---
node: rotator.notEquals
---

# Not Equal Rotator

Returns true when two rotators do not turn to exactly the same angles.

## Inputs

| Pin | Type |
| --- | --- |
| A | Rotator |
| B | Rotator |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Bool |

## Notes

- Pitch, yaw and roll must each match exactly. Angles wrap, so 0 and 360 degrees count as equal. [**Find Array Item**](find-array-item.md) and [**Has Array Item**](has-array-item.md) compare the numbers instead, so there 0 and 360 differ.
- Calculated rotators can differ by tiny amounts: use [**Nearly Equal Rotator**](nearly-equal-rotator.md) to compare those.
