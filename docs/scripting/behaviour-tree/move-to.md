---
node: bt.task.moveTo
---

# Move to

Moves the actor to a world position along the navigation mesh.

## Settings

| Setting | Default | Description |
| --- | --- | --- |
| Destination | 0, 0, 0 | The world position to move to. |
| Accept Radius | 50 | How close to the destination, in world units (centimetres), the actor must get to count as arrived, its height included. The default is 50; a smaller value than 2 counts as 2, as close as an actor comes to rest. |

## Notes

- The task stays running until the actor is within **Accept Radius** of the destination, then succeeds. The distance is measured on the NavMesh, up and down as well, so an actor under a destination on another floor has not arrived. The graph's [Move to](../class/move-to.md) leaves the height out, and has a fixed radius of 75.
- An actor with a Dynamic [Rigid Body](../../components/rigid-body.md) in a 3D Physics World can be in the air over the destination. The task succeeds once it is within the **Height** of its [Nav Agent](../../components/nav-agent.md) of the NavMesh there, or within Accept Radius if that is larger.
- The actor brakes from that moment, so it comes to rest nearer the destination than Accept Radius: up to its braking distance further on, which is **Max Speed** × Max Speed ÷ (2 × **Max Acceleration**) of its Nav Agent, about 70 units at the defaults. At the defaults it rests about 70 units before the destination with an Accept Radius of 150, and about 20 before it with 50, since an actor also slows down over its last stretch. An actor that is fast for its acceleration runs past a destination with a small Accept Radius: at 600 and 800 it passes it by about 130 units. Raise Max Acceleration or Accept Radius then.
- It needs a baked NavMesh in the scene and a **Nav Agent** component on the actor, otherwise it fails. It also fails when the destination is farther than about 400 units (4 m) from the NavMesh along any axis, or the actor is not standing on it, nor near it, [as for the graph's Move to](../class/move-to.md#notes); a destination closer than that snaps onto the mesh, and the distance is measured from there.
- The task ends a move already under way for the actor, such as a graph's [Move to](../class/move-to.md), whose **On Finished** runs with **Aborted**. When the task cannot happen, the actor stops where it is.
- Each failure warns once for each actor and reason, naming the actor, in the **Output Log** and the **Preview Session Report**.
- When no route on the NavMesh leads to the destination, the actor walks as close as it can get, Play warns once, and the task fails once the actor has stopped, as the graph's [Move to](../class/move-to.md) does. The same goes for a destination that the actor cannot get within **Accept Radius** of, such as one on a floor above it. Such a failure can come half a second after the actor stopped.
- The task fails when another move replaces its own, such as a graph's [Move to](../class/move-to.md) or a second Move to task for the same actor, or when [Stop Movement](../class/stop-movement.md) stops it. The other move goes on.
- If the tree aborts the task, the actor stops, unless another move has replaced the task's.
