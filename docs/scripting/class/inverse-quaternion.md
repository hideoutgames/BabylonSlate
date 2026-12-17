---
node: quat.inverse
---

# Inverse Quaternion

Returns the quaternion that undoes a rotation.

## Inputs

| Pin | Type |
| --- | --- |
| In | Quaternion |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Quaternion |

## Notes

- The input is normalised first, so the result is always a normalised quaternion that undoes its rotation. A quaternion of length 0 gives no rotation (0, 0, 0, 1).
