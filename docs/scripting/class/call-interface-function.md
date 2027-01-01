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
- It does not wait for a method with a latent node such as [Delay](delay.md): **Out** runs at once, the outputs return their defaults and the method finishes on its own.
- If the target does not implement the interface, no handler runs, **Out** still runs and the outputs return their defaults.
- If **Target** is connected to a reference that is empty, nothing runs, **Out** still runs, the outputs return the default for their type and an error is logged.
