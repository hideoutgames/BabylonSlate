---
node: navigation.isPathValid
---

# Is Path Valid

Checks whether a walkable route exists between two points.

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
| Valid | Bool |

## Notes

- **Valid** is false when no route exists, or when a point is more than 400 units (4 m) from the mesh.
- Needs a navigation mesh in the current scene: bake one with **Bake NavMesh** in the NavMesh actor's **Inspector**, or set its **Type** to **Dynamic**. While a Dynamic one [is being built](is-navigation-being-built.md), **Valid** can be false for a way that is still to come.
