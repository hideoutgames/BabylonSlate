---
node: navigation.getRandomPointInRadius
---

# Get Random Point in Radius

Picks a random walkable point within a radius of a position.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Center | Vector3 |  |
| Radius | Float | How far from **Center** the point may lie, in world units, measured along the ground. |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |
| Point | Vector3 |
| Found | Bool |

## Notes

- **Found** is false when the centre is more than 400 units (4 m) from the mesh or no point could be picked. **Point** is then the zero vector.
- Distance is measured along the ground, ignoring height: across X and Z on a Ground [NavMesh](../../components/nav-mesh.md), across X and Y on a 2D one, where the point keeps the Z of **Center**. A **Center** above or below the mesh still finds points under its circle.
- Every point lies on the navigation mesh and can be walked to from the mesh under **Center**; parts of the circle that are off the mesh or cut off from it are never picked. Points are spread evenly over the rest of the circle.
- Draws come from the Play session's random seed, so a session started with the same seed picks the same points.
- Needs a navigation mesh in the current scene: bake one with **Bake NavMesh** in the NavMesh actor's **Inspector**, or set its **Type** to **Dynamic**. While a Dynamic one [is being built](is-navigation-being-built.md), only ground that is there is picked.
