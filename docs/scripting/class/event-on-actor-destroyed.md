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

- Use it for cleanup. The actor has left the scene when the event runs (Get All Actors of Class no longer lists it), but it is still valid here: [Is Valid](is-valid.md) on Self returns true, and its name, location, variables and components read as usual. Its components' **Event Destroyed** runs first, each seeing the actor and itself valid.
- Once the event returns, the actor counts as destroyed for everyone, including references other actors stored.
- [Destroy Actor](destroy-actor.md) on Self here does nothing and does not run the event again. A **Delay** or other waiting node started here never continues, and nothing you start here can keep the actor alive. Actors you spawn here are new actors and play normally.
- Runs when the actor is destroyed during play: by [Destroy Actor](destroy-actor.md), or when a scene change removes it (after the Game Instance's [Event On Scene Exit](event-on-scene-exit.md)). It does not run when Play stops or the game quits; use [Event On End](event-on-end.md) on the Game Instance for that.
- On a component class the node is titled **Event Destroyed**. It also runs when [Remove Component](remove-component.md) takes the component off its actor, with the component still valid, and, unlike the actor's event, when Play stops.
- In a [Scene Script or Scene Layer Script](../scene-scripts.md) it runs when that Scene or layer ends, with **Self** still valid, so you can read its variables and call its functions and events there.
