---
node: flow.event.destroyed
---

# Event On Actor Destroyed

Runs when the actor this graph belongs to is destroyed.

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- Use it for cleanup. The actor is already being removed when the event runs.
- Runs when the actor is destroyed during play: by [Destroy Actor](destroy-actor.md), or when a scene change removes it (after the Game Instance's [Event On Scene Exit](event-on-scene-exit.md)). It does not run when Play stops or the game quits; use [Event On End](event-on-end.md) on the Game Instance for that.
- On a component class the node is titled **Event Destroyed**.
