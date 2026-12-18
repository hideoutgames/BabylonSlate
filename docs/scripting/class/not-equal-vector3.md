---
node: vector.notEquals
---

# Not Equal Vector3

Returns true when two Vector3 values are not exactly the same.

## Inputs

| Pin | Type |
| --- | --- |
| A | Vector3 |
| B | Vector3 |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Boolean |

## Notes

- Every axis must match exactly. Calculated vectors can differ by tiny amounts: use [**Nearly Equal Vector3**](nearly-equal-vector3.md) to compare those.
