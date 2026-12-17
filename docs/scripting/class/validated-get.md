---
node: variables.getValidated
---

# Validated Get

Reads an object variable and runs **Is Valid** only if it holds an object that still exists.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Target | Object Reference | Object that owns the variable. Shown only for variables that belong to another object. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Is Valid | Exec |  |
| Not Valid | Exec |  |
| Value | Object Reference | The object held by the variable. Use it after **Is Valid**. |

## Notes

- **Not Valid** runs when the variable is empty, when it holds an object that has been destroyed, or when **Target** is connected to an empty or destroyed reference, which also logs an error.
- **Value** is set only in the event that runs this node. Read it from nodes in the same event; a node run by another event, such as **Event Tick**, reads it as empty. To use the object in another event, store it in a variable.
- Works with single Object variables. For arrays, maps, classes and assets, use [**Get Variable**](get-variable.md).
- Right-click the node and choose **Convert to Get** to turn it into a [**Get Variable**](get-variable.md) node. Its Value wires stay; what ran into **In** now runs on to the node that followed **Is Valid**, and the **Not Valid** wire is removed.
