---
node: bt.task.moveTo
---

# Move to

Moves the actor to a world position along the navigation mesh.

## Settings

| Setting | Default | Description |
| --- | --- | --- |
| Destination | 0, 0, 0 | The world position to move to. |
| Accept Radius | 50 | How close to the destination, in world units (centimetres), the actor must get to count as arrived. The default is 50. |

## Notes

- The task stays running until the actor is within **Accept Radius** of the destination, then succeeds.
- It needs a baked NavMesh in the scene and a **Nav Agent** component on the actor, otherwise it fails. It also fails when the destination is farther than 400 units (4 m) from the NavMesh, or the actor is not standing on it; a destination closer than that snaps onto the mesh.
- Each failure warns once for each actor and reason, naming the actor, in the **Output Log** and the **Preview Session Report**.
- When no route on the NavMesh leads to the destination, the actor walks as close as it can get and the task keeps running; Play warns once, as for a failure.
- If the tree aborts the task, the actor stops.
