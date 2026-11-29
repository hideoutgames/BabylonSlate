---
node: literal.makeClass
---

# Make Class

Returns a class that you pick on the node.

## Inputs

| Pin | Type |
| --- | --- |
| In | Object Class |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Out | Object Class | The Class, typed as the one picked, so it connects to Class inputs that need it, such as **Class ID** on [**Spawn Actor (Async)**](spawn-actor-async.md). |

## Notes

- Use it with nodes that take a Class input. If **In** is wired, the wired value passes through unchanged.
