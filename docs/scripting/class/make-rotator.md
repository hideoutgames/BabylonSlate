---
node: struct.makeRotator
---

# Make Rotator

Builds a rotator from pitch, yaw and roll angles in degrees.

## Inputs

| Pin | Type |
| --- | --- |
| Pitch | Float |
| Yaw | Float |
| Roll | Float |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Rotator |

## Notes

- Pitch turns about the X axis, Yaw about the vertical Y axis and Roll about the Z axis.
- The turns apply in the order Yaw, Pitch, Roll, each about the axes the earlier turns left (Y, then X, then Z). Changing one angle can therefore move where the others point.
