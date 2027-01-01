---
node: interface.call
---

# Call Interface Function

Calls a Script Interface method on another object and continues when it returns.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Target | Object Reference | Object to call. Left unconnected the pin shows **Self** and calls the object that runs the graph. |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- **Add Node** lists one Call Interface entry for each method of each Script Interface in the project; the method's inputs and outputs appear as extra pins.
- **Out** runs when the method reaches its **Output** node. When a latent node such as [Delay](delay.md) lies on the way there, the call waits for it and gives the outputs as they are then. On a way without one it goes on at once, also in a method that waits somewhere else, and the rest of the method finishes on its own.
- The node shows the latent nodes' clock icon while a Class in the project implements the method so that it can wait. What contains such a call waits too, such as a function's own Call nodes.
- When another call replaces what the method waits for, this graph ends with it, as at a [Call Function](call-function.md).
- If the object running the graph is destroyed while the call waits, the graph stops there, as it does at a **Delay**. If the **Target** is destroyed, **Out** runs and the outputs return their defaults.
- If the method fails, the error is reported in the **Output Log** and the call ends as a [**Call**](call-function.md) of it does: **Out** runs with the outputs' defaults, except after an [`async` Code method](../code.md#async-methods), where the nodes after the call do not run.
- If the target does not implement the interface, no handler runs, **Out** still runs and the outputs return their defaults.
- If **Target** is connected to a reference that is empty, nothing runs, **Out** still runs, the outputs return the default for their type and an error is logged.
