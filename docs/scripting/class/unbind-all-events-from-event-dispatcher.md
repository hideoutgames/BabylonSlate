---
node: flow.dispatcher.unbindAll
---

# Unbind All Events From Event Dispatcher

Removes every event bound to an Event Dispatcher.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Target | Object Reference | The object whose dispatcher is cleared. For a dispatcher of this graph's own class the pin shows **Self**. |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- **Add Node** names it after the dispatcher, such as **Unbind All Events From On Damaged**.
- In [Code](../code.md#event-dispatchers), a dispatcher's `unbindAll()` does the same.
