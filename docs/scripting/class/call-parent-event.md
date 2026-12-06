---
node: flow.event.callParent
---

# Call Parent Event

Runs the parent class's version of an event that this graph overrides.

## Inputs

| Pin | Type |
| --- | --- |
| In | Exec |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- The editor adds it when you override an inherited event, wired between the event and your own logic.
- To add it back after deleting it, right-click or long-press the event in the Event Graph and choose **Add Super Node**, or select the event and press <kbd>Alt</kbd>+<kbd>S</kbd> ([Keyboard shortcuts](../../start/shortcuts.md#editing)). The node is wired from the event when the event's output is free; otherwise it is added beside the event for you to wire. The item is offered for a built-in event and for a custom event the parent class declares, and is unavailable while the event already has this node.
- For built-in events, the running event's values are passed on unless you connect an input to replace one. Custom events receive exactly the values you connect.
