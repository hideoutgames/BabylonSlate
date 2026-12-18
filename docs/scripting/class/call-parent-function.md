---
node: functions.callParent
---

# Call Parent Function

Runs the parent class's version of the function this override replaces, and returns its outputs.

## Inputs

| Pin | Type |
| --- | --- |
| In | Exec |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- It exists only in the graph of an [override](../functions.md#override-a-parent-function). The node is titled with the function, such as **Call Describe Parent**, and has the function's inputs and outputs as extra pins. It follows the function: when the parent renames it or changes its inputs and outputs, the node changes with it.
- A new override comes with it, wired between its input and output nodes, so the override starts out doing what the parent does. To add it back after deleting it, right-click or long-press the override's input node and choose **Add Super Node**, or select that node and press <kbd>Alt</kbd>+<kbd>S</kbd>. **Add Node** also lists it inside the override, and only there.
- It runs the nearest version above the class whose graph it is in, on the same object, whatever class the object is. A class in between that does not override the function is skipped. Renaming the parent class keeps it working.
- If no class above has a version of its own (the function belongs to an engine base such as **Custom Easing Curve**, or the parent's version never reaches its output node), the outputs return their defaults. An engine base's built-in behaviour, such as Custom Easing Curve's straight line, is not a parent version.
- For a [Pure function](../functions.md#pure-functions) it has no **In** or **Out** and runs when a node reads its outputs. If the parent's version waits (for example it contains a [**Delay**](delay.md)), **Out** runs after it finishes. A [Pass-By-Reference](../functions.md#pass-by-reference) input passes the caller's variable on, so the parent's version can change it.
- A parent that is a [Code](../code.md#extend-it-with-a-graph-class) class runs its method, as `super.<method>()` does in Code.
- **Compiler Results** reports the node outside an override of its function, and when the parent no longer has the function.
