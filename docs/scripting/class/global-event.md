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
- It runs on every object whose class has it while that object is in play, from just before its **Begin Play** or **On Init** until it is destroyed. Objects run it in the order they began.
- A graph holds one per Global Event, in its Event Graph. It is not offered inside functions, transition rules or classes that never run as an object in play, such as Function Libraries.
- A Delay or other latent node after it waits on its own: the call that started it has already continued.
