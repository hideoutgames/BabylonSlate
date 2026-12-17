---
node: bt.component.setBlackboardValue
---

# Set Blackboard Value

Stores a value under a key in a Behaviour Tree component's Blackboard.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Target | BehaviourTreeComponent Reference | The Behaviour Tree component whose Blackboard to change. |
| Key | String | Name of a key in the Blackboard its tree uses. |
| Value | Any | The value to store. Its type must match the key's. |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- The tree's decorators and services see the new value on its next update, and a decorator that observes the key aborts branches just as when a task sets it.
- A value set before the tree first runs, such as in **Event Begin Play**, is already there on its first update.
- A key the Blackboard lacks, a value of another type, or a component with no Behaviour Tree sets nothing and shows one warning per actor and key in the **Output Log** and the **Preview Session Report**.
- An empty **Key** sets nothing and shows a warning in **Compiler Results**.
- Use it from Actor class and Scene graphs; tasks and services of the tree use [**Set Blackboard**](set-blackboard.md). See [Behaviour Trees](../../ai/behaviour-trees.md#feeding-a-tree-from-a-class-graph).
