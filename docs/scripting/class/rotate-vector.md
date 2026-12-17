---
node: quat.rotateVector
---

# Rotate Vector

Rotates a vector by a quaternion and returns the result.

## Inputs

| Pin | Type |
| --- | --- |
| Quaternion | Quaternion |
| Vector | Vector3 |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Vector3 |

## Notes

- The quaternion is normalised first, so only its direction matters; a quaternion of length 0 leaves the vector unchanged.
