---
asset: Blackboard
---

# Blackboard

Shared keys that a Behaviour Tree reads and writes.

## Create

In the **Content Browser**, choose **New Asset > AI > Blackboard**.

## Editor

Double-tap a Blackboard to open it. The window has **Keys** and an **Inspector**.

- **Keys**: one row per key with its type colour and type. **+** adds a key, the duplicate button copies the selected key with its type and default value under a new name, such as `target_1`, and the trash button deletes the selected one. Double-tap a name (or press <kbd>F2</kbd>) to rename it; tap the type to change it.
- **Inspector**: the selected key's **Name**, **Type**, **Enum Type** or **Record Type**, and **Default Value**.

## Settings

| Setting | Description |
| --- | --- |
| Name | The key's name. Tree nodes refer to the key by this name. |
| Type | The kind of value the key holds, such as **Bool**, **Float**, **String** or **Vector3**. For an **Enum** or **Structure / Data Definition** key, also pick the **Enum Type** or **Record Type**. See [Pin Types](../scripting/pin-types.md). |
| Default Value | The value the key starts with. The fields depend on the type. |

## Notes

- A Behaviour Tree uses one Blackboard. Pick it in the tree's **Blackboard** window. The [Behaviour Tree component](../components/behaviour-tree.md) can use another Blackboard instead.
- Keys are listed in the tree for reference; edit them here.
- Read and write keys from tree nodes, or from a custom node with [Get Blackboard](../scripting/class/get-blackboard.md) and [Set Blackboard](../scripting/class/set-blackboard.md).

## Related

- [Behaviour Trees](../ai/behaviour-trees.md)
- [Behaviour Tree](behaviour-tree.md)
- [Structures and Enums](../scripting/structures-and-enums.md)
