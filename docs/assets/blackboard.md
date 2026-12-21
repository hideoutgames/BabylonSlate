---
asset: Blackboard
---

# Blackboard

Shared keys that a Behaviour Tree reads and writes.

## Create

In the **Content Browser**, choose **New Asset > AI > Blackboard**.

## Editor

Double-tap a Blackboard to open it. The window has **Keys** and an **Inspector**.

- **Keys**: one row per key with its type colour and type. **Add Key** (**+**) adds a key named `key` (then `key_1`, and so on), **Duplicate Key** copies the selected key with its type and default value under a new name, such as `target_1`, and **Delete Key** deletes the selected one. Double-tap a name (or press <kbd>F2</kbd>) to rename it; a refused name stays in the field with the reason until you fix it or press <kbd>Esc</kbd>; tap the type to change it.
- **Inspector**: the selected key's **Name**, **Type**, **Enum Type** or **Record Type**, **Default Value** and **Unit**.

## Settings

| Setting | Description |
| --- | --- |
| Name | The key's name. Tree nodes refer to the key by this name. It cannot be empty or the same as another key's name (capitals count); a refused name is not applied, and the reason shows under it. Any other characters are allowed. |
| Type | The kind of value the key holds, such as **Bool**, **Float**, **String** or **Vector3**. For an **Enum** or **Structure / Data Definition** key, also pick the **Enum Type** or **Record Type**. An **Object** key holds any actor or component, such as a target to move to; it has no class to pick. See [Pin Types](../scripting/pin-types.md). |
| Default Value | The value the key starts with. The fields depend on the type. |
| Unit | For Int, Float and vector keys: a unit, such as **Pixels**, shown after the value wherever it is edited. The value is unchanged. |

## Notes

- A Behaviour Tree uses one Blackboard. Pick it in the tree's **Blackboard** window. The [Behaviour Tree component](../components/behaviour-tree.md) can use another Blackboard instead.
- Keys are listed in the tree for reference; edit them here.
- Read and write keys from tree nodes, or from a custom node with [Get Blackboard](../scripting/class/get-blackboard.md) and [Set Blackboard](../scripting/class/set-blackboard.md).

## Related

- [Behaviour Trees](../ai/behaviour-trees.md)
- [Behaviour Tree](behaviour-tree.md)
- [Structures and Enums](../scripting/structures-and-enums.md)
