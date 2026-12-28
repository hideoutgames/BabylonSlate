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
- One Behaviour Tree per actor: only the first runs.
- The tree starts when Play begins.
- If **Behaviour Tree** is empty, or names a tree that Play did not load, the actor runs no tree and Play reports an error that names the actor. It appears in the **Output Log** and the **Preview Session Report** under the Scene, Scene Layer or Class that holds the actor; choosing it opens that asset. With **Pause on Errors**, Play pauses on it.
- If you change the tree or the Blackboard during Play, the running tasks are aborted and the new tree starts from its root with fresh Blackboard defaults, including over values a graph set.
- Tasks that move the actor, such as [Move to](../scripting/behaviour-tree/move-to.md), need a [Nav Agent](nav-agent.md) on the actor and a baked [NavMesh](nav-mesh.md).
- Actor class and Scene graphs reach the tree's Blackboard through the component: [Get Blackboard Value](../scripting/class/get-blackboard-value.md) and [Set Blackboard Value](../scripting/class/set-blackboard-value.md) take it as their target. A value set in **Event Begin Play** is there for the tree's first update. See [Feeding a tree from a Class graph](../ai/behaviour-trees.md#feeding-a-tree-from-a-class-graph).
- Custom tasks, decorators and services read and write Blackboard values with [Get Blackboard](../scripting/class/get-blackboard.md) and [Set Blackboard](../scripting/class/set-blackboard.md).

## Related

- [Behaviour trees](../ai/behaviour-trees.md)
- [Behaviour Tree nodes](../scripting/behaviour-tree/index.md)
