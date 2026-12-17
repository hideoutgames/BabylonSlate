---
node: bt.component.getBlackboardValue
---

# Get Blackboard Value

Returns a key's value from a Behaviour Tree component's Blackboard, and whether the key exists.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Target | BehaviourTreeComponent Reference | The Behaviour Tree component whose Blackboard to read. |
| Key | String | Name of a key in the Blackboard its tree uses. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Value | Wildcard | The key's current value: its default until the tree or a graph sets it. Its type matches the pin you connect it to, which should be the key's type. |
| Found | Boolean | True when the component's Blackboard has **Key**. |

## Notes

- When the Blackboard has no such key, or the component has no Behaviour Tree, **Value** is None and **Found** is false.
- An empty **Key** reads nothing and shows a warning in **Compiler Results**.
- Use it from Actor class and Scene graphs; tasks, decorators and services of the tree use [**Get Blackboard**](get-blackboard.md). See [Behaviour Trees](../../ai/behaviour-trees.md#feeding-a-tree-from-a-class-graph).
