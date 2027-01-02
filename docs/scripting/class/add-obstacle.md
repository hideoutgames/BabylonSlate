---
node: navigation.addObstacle
---

# Add Obstacle

Blocks part of the navigation mesh with an unwalkable box or cylinder.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Kind | NavObstacleKind | Box or Cylinder. Defaults to Box. |
| Pose | Vector3 | Centre of the volume, in world units. |
| Size | Vector3 | Full extent of the volume along each axis. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Out | Exec |  |
| ID | String | Identifier to pass to [**Remove Obstacle**](remove-obstacle.md). |

## Notes

- Pose is the centre of the volume and Size is its full extent. A cylinder takes its diameter from X and Z and its height from Y.
- Works when the **Type** of the scene's navigation mesh is **Dynamic Obstacles** or **Dynamic**. On a Dynamic one the ground is built again around it at once, without the half second that a moved actor takes to count.
- A Dynamic Obstacles mesh has room for 1024 obstacles at a time, dynamic [NavMesh Blockers](../../components/nav-mesh-blocker.md) included. One wider than about 22 cells (4.5 m at the default **Cell Size**) can take the room of several.
- On a Ground [NavMesh](../../components/nav-mesh.md) it also closes the ground under the volume where there is less than the NavMesh's **Walkable Height** of room. On Dynamic Obstacles it does not keep the agents' radius clear around it, so add that to **Size** if they should stay away.
- An obstacle that cannot be carved whole is not carved at all: **ID** is empty, and the **Output Log** says why, once for each reason. That includes one whose Size is 0 along an axis.
