---
component: NavAgentComponent
---

# Nav Agent

Lets an actor find and follow paths across the NavMesh.

## Add it

Select an actor, then choose **Add Component > AI > Nav Agent**. The scene needs a [NavMesh](nav-mesh.md), baked or of Type **Dynamic**.

## Settings

| Setting | Description |
| --- | --- |
| Radius | Agent radius in world units. Minimum 5. Default 50. |
| Height | Agent height in world units. Minimum 10. Default 200. |
| Max Speed | Top walking speed, in units per second. Default 350. |
| Max Acceleration | How quickly it reaches that speed, in units per second squared. Default 800. |

## Notes

- Works in world scenes and in Scene Layers.
- One Nav Agent per actor: only the first is used, and Compiler Results warns about a second one.
- Give it a destination with [Move to](../scripting/class/move-to.md) and stop it with [Stop Movement](../scripting/class/stop-movement.md). A [Behaviour Tree](behaviour-tree.md) can do the same with its Move to tasks.
- The agent moves on the plane its [NavMesh](nav-mesh.md) was baked on and faces the direction it moves: it turns around Y on Ground and around Z on 2D. On 2D it keeps its own **Z-Order**.
- A script can place it: after [Set Actor Location](../scripting/class/set-actor-location.md) it goes on to its destination from the new place. So it does from where a loaded save puts it. Moved by less than its Radius along the ground, or only up or down, it keeps its speed, so a script can nudge it or set its height every tick. Once a move has ended, the agent stays where it is placed.
- The agent walks with the actor's pivot on the NavMesh, so put the pivot at the feet, or move the mesh up inside the actor. The NavMesh lies over the real ground by up to one **Cell Height** (20 by default), how much depends on the lowest geometry it was baked from. If the feet stand visibly above the ground, lower the [NavMesh](nav-mesh.md)'s **Cell Height** and bake again, or move the mesh down inside the actor.
- A scene supports up to 128 agents at once. The [Move to](../scripting/class/move-to.md) of any other fails and warns once, until an agent leaves.
- An actor with a Dynamic [Rigid Body](rigid-body.md) in a 3D Physics World, on a Ground NavMesh, stays under physics. Navigation steers it along the ground and gravity still applies.
- Do not combine it with [Movement](movement.md) on one actor.

## Related

- [Navigation](../ai/navigation.md)
- [Find Path to](../scripting/class/find-path-to.md)
