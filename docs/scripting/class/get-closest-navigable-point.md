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
| Found | Bool |

## Notes

- **Found** is false when no part of the mesh lies within 400 units (4 m) of the point. **Closest** is then the zero vector.
- On a 2D [NavMesh](../../components/nav-mesh.md), **Closest** keeps the Z of **Point**.
- Needs a navigation mesh in the current scene: bake one with **Bake NavMesh** in the NavMesh actor's **Inspector**, or set its **Type** to **Dynamic**. While a Dynamic one [is being built](is-navigation-being-built.md), **Found** can be false where ground is still to come.
