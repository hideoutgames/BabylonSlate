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

- The editor adds it when you override an inherited event, wired between the event and your own logic. Only a class whose parent is another Class or a Code asset has it: an engine class such as Actor or Object has no script to run, so a class made directly from one gets no Call Parent Event and **Add Super Node** is not offered.
- To add it back after deleting it, right-click or long-press the event in the Event Graph and choose **Add Super Node**, or select the event and press <kbd>Alt</kbd>+<kbd>S</kbd> ([Keyboard shortcuts](../../start/shortcuts.md#editing)). The node is wired from the event when the event's output is free; otherwise it is added beside the event for you to wire. The item is offered for a built-in event and for a custom event the parent class declares, and is unavailable while the event already has this node.
- It runs the version of this class's parent, whatever the parent is called: renaming the parent class, or the parent's custom event, keeps it working. If the parent no longer has the custom event, **Compiler Results** reports the node.
- For built-in events, the running event's values are passed on unless you connect an input to replace one. Custom events receive exactly the values you connect. Each value's output gives what the parent received: on **Event Tick** and **Event Physics Tick**, the running event's **Delta Seconds** when nothing is connected.
