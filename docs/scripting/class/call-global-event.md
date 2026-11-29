---
node: globalEvent.call
---

# Call Global Event

Runs the [Global Event](../../assets/global-event.md) on every object that receives it, in the order they began, then continues.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- **Add Node** names it **Call Global \<Name\>**, under **Global Events**. It has one input for each of the Global Event's fields, in order, and no Target: every receiver in the running game hears it, including the object that calls it.
- It reaches every object loaded so far, including objects whose **Begin Play** has not run yet; see [Global Event](global-event.md).
- **Out** continues once every receiver has started. Latent nodes inside them do not hold it up.
- With no receivers it does nothing. It works anywhere a graph runs exec nodes, functions included.
