---
node: literal.toStringVec3
---

# To String (Vector3)

Converts a Vector3 to text that lists its x, y and z values.

## Inputs

| Pin | Type |
| --- | --- |
| In | Vector3 |

## Outputs

| Pin | Type |
| --- | --- |
| Out | String |

## Notes

- The text looks like {x: 1, y: 2, z: 3}.
- Each number is rounded for display as [To String (Float)](to-string-float.md) rounds it, so 0.30000000000000004 shows as 0.3.
