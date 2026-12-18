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
| Out | Boolean |

## Notes

- Pitch, yaw and roll must each match exactly. Angles wrap, so 0 and 360 degrees count as equal.
- Calculated rotators can differ by tiny amounts: use [**Nearly Equal Rotator**](nearly-equal-rotator.md) to compare those.
