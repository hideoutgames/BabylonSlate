---
node: vector.notEquals4
---

# Not Equal Vector4

Returns true when two Vector4 values are not exactly the same.

## Inputs

| Pin | Type |
| --- | --- |
| A | Vector4 |
| B | Vector4 |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Boolean |

## Notes

- Every axis must match exactly. Calculated vectors can differ by tiny amounts: use [**Nearly Equal Vector4**](nearly-equal-vector4.md) to compare those.
