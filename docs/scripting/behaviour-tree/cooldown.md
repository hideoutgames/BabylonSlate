---
node: bt.decorator.cooldown
---

# Cooldown

Stops a node from running again for a set time after it finishes.

## Settings

| Setting | Default | Description |
| --- | --- | --- |
| Abort Mode | None | Controls whether a change in the result interrupts running nodes: None, Self, Lower Priority or Both. With Lower Priority, the end of the cooldown interrupts a lower-priority branch. |
| Duration MS | 1000 | How long the node is blocked, in milliseconds. |

## Notes

- While the cooldown runs, the node fails straight away, so a Selector moves on to its next child.
- The cooldown starts when the node finishes or is aborted. A node with a [**Loop**](loop.md) finishes when its loop ends, also when another decorator ends it between two runs.
