---
node: bt.event.abort
---

# Event On Abort

Runs when the Behaviour Tree stops this task before it finishes.

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- It also runs when the Behaviour Tree component changes its tree. It does not run when the actor is destroyed: use the actor's [**Event On Actor Destroyed**](event-on-actor-destroyed.md) for that.
- Use it to clean up, for example by stopping movement or resetting Blackboard values.
- Only available in classes based on BTTask. [**Finish Execute**](finish-execute.md) has no effect here.
