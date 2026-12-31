---
node: bt.event.activate
---

# Event On Activate

Runs once when the Behaviour Tree starts this task.

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- Only available in classes based on BTTask.
- [**Event On Tick**](event-on-tick.md) runs in the same update, so you can start the work here and call [**Finish Execute**](finish-execute.md) when it is done. A task that finishes here runs no Event On Tick.
- A task with neither this event, Event On Tick nor a [Global Event](../../assets/global-event.md), its own or inherited, fails at once: nothing could finish it.
