---
component: BehaviourTreeComponent
---

# Behaviour Tree

Runs a Behaviour Tree on an actor to drive its AI.

## Add it

Select an actor, then choose **Add Component > AI > Behaviour Tree**.

## Settings

| Setting | Description |
| --- | --- |
| Behaviour Tree | The [Behaviour Tree](../assets/behaviour-tree.md) to run. |
| Blackboard | Optional. A [Blackboard](../assets/blackboard.md) to use instead of the one linked to the tree. Empty uses the tree's own. |

## Notes

- Works in world scenes and in Scene Layers.
- The tree starts when Play begins.
- If **Behaviour Tree** is empty, or names a tree that Play did not load, the actor runs no tree and Play reports an error that names the actor. It appears in the **Output Log** and the **Preview Session Report** under the Scene, Scene Layer or Class that holds the actor; choosing it opens that asset. With **Pause On Errors**, Play pauses on it.
- If you change the tree or the Blackboard during Play, the running tasks are aborted and the new tree starts from its root with fresh Blackboard defaults.
- Tasks that move the actor, such as [Move To](../scripting/behaviour-tree/move-to.md), need a [Nav Agent](nav-agent.md) on the actor and a baked [NavMesh](nav-mesh.md).
- Custom tasks, decorators and services read and write Blackboard values with [Get Blackboard](../scripting/class/get-blackboard.md) and [Set Blackboard](../scripting/class/set-blackboard.md).

## Related

- [Behaviour trees](../ai/behaviour-trees.md)
- [Behaviour Tree nodes](../scripting/behaviour-tree/index.md)
