---
node: navigation.findPathTo
---

# Find Path to

Finds a walkable route between two points on the navigation mesh.

## Inputs

| Pin | Type |
| --- | --- |
| In | Exec |
| From | Vector3 |
| To | Vector3 |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |
| Path | Array of Vector3 |

## Notes

- **Path** lists the corner points from **From** to **To**. It is empty when no route exists, or when a point is farther from the mesh than 400 units (4 m) along any axis. A point closer than that is snapped onto the mesh, as [Move to](move-to.md) does.
- On a 2D [NavMesh](../../components/nav-mesh.md) every point takes the Z of **From**.
- Needs a navigation mesh in the current scene: bake one with **Bake NavMesh** in the NavMesh actor's **Inspector**, or set its **Type** to **Dynamic**. While a Dynamic one [is being built](is-navigation-being-built.md), an empty **Path** can mean "not yet".
