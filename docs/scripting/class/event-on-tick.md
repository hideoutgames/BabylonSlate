---
node: bt.event.tick
---

# Event On Tick

Runs every update while a task is active, or as its node starts and at each interval for a service.

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- In a BTTask class it runs every update until the task finishes. In a BTService class it runs as the node it is attached to starts, then at the service's interval while that node is active.
- Not available in BTDecorator classes.
