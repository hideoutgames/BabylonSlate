---
component: NavAgentComponent
---

# Nav Agent

Lets an actor find and follow paths across the baked NavMesh.

## Add it

Select an actor, then choose **Add Component > AI > Nav Agent**. The scene needs a baked [NavMesh](nav-mesh.md).

## Settings

| Setting | Description |
| --- | --- |
| Radius | Agent radius in world units. Minimum 5. Default 50. |
| Height | Agent height in world units. Minimum 10. Default 200. |
| Max Speed | Top walking speed, in units per second. Default 350. |
| Max Acceleration | How quickly it reaches that speed, in units per second squared. Default 800. |

## Notes

- Works in world scenes and in Scene Layers.
- Give it a destination with [Move to](../scripting/class/move-to.md) and stop it with [Stop Movement](../scripting/class/stop-movement.md). A [Behaviour Tree](behaviour-tree.md) can do the same with its Move to tasks.
- The agent faces the direction it moves.
- A script can place it: after [Set Actor Location](../scripting/class/set-actor-location.md) it goes on to its destination from the new place. So it does from where a loaded save puts it. Moved by less than its Radius along the ground, or only up or down, it keeps its speed, so a script can nudge it or set its height every tick.
- A scene supports up to 128 agents at once.
- An actor with a Dynamic [Rigid Body](rigid-body.md) in a 3D scene stays under physics. Navigation steers it along the ground and gravity still applies.
- Do not combine it with [Movement](movement.md) on one actor.

## Related

- [Navigation](../ai/navigation.md)
- [Find Path to](../scripting/class/find-path-to.md)
