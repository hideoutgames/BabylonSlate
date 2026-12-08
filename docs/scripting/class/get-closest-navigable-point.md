---
node: navigation.getClosestNavigablePoint
---

# Get Closest Navigable Point

Finds the point on the navigation mesh nearest to a position.

## Inputs

| Pin | Type |
| --- | --- |
| In | Exec |
| Point | Vector3 |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |
| Closest | Vector3 |
| Found | Boolean |

## Notes

- **Found** is false when no part of the mesh lies within 400 units (4 m) of the point. **Closest** is then the zero vector.
- Needs a baked navigation mesh in the current scene; use **Bake NavMesh** in the NavMesh actor's **Inspector**.
