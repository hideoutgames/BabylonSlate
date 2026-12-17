---
node: literal.toStringRotator
---

# To String (Rotator)

Converts a Rotator to text that lists its pitch, roll and yaw.

## Inputs

| Pin | Type |
| --- | --- |
| In | Rotator |

## Outputs

| Pin | Type |
| --- | --- |
| Out | String |

## Notes

- Values are in degrees, and the text looks like {pitch: 0, roll: 0, yaw: 90}.
- Each number is rounded for display as [To String (Float)](to-string-float.md) rounds it, so 0.30000000000000004 shows as 0.3.
