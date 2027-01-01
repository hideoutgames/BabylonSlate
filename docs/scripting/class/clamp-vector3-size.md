---
node: vector.clampSize
---

# Clamp Vector3 Size

Keeps a vector's length between a minimum and a maximum.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Vector | Vector3 |  |
| Min | Float | Defaults to 0. |
| Max | Float | Defaults to 1. |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Vector3 |

## Notes

- The direction does not change. A zero vector stays zero.
- When **Min** is above **Max**, the length becomes **Min**.
