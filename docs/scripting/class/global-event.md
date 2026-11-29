---
node: globalEvent.event
---

# Global Event

Runs when any graph calls this [Global Event](../../assets/global-event.md).

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- **Add Node** lists it as **Add Global \<Name\>** under **Global Events**, and the node is titled **Global \<Name\>**, such as **Global Score Changed**. It has one output for each of the Global Event's fields, in order.
- It runs on every object whose class has it, from the moment the object is loaded into the game until it is destroyed, in the order objects were loaded. Everything a load brings in listens before any **Begin Play** of that load, so a call from a Begin Play, the Scene script's included, reaches the whole Scene.
- **It can run before the object's own Begin Play**, which still runs once afterwards. Do setup the event needs in this graph, or check a variable Begin Play sets.
- A graph holds one per Global Event, in its Event Graph. It is not offered inside functions, transition rules or classes that never run as an object in play, such as Function Libraries.
- A Delay or other latent node after it waits on its own: the call that started it has already continued.
