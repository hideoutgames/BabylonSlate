---
node: component.remove
---

# Remove Component

Destroys a component and takes it off its actor.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Target | ActorComponent Reference | The component to remove. |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- The component is destroyed as it is when its actor is: a component Class's graph gets its destroyed event, and every reference to the component then reads as not valid, as [Is Valid](is-valid.md) reports.
- Its **Event Destroyed** still reads the component as valid, with its variables and location. Removing it again there does nothing.
- What it draws disappears, a sound it plays stops, particles it shows are cleared and its collider leaves the actor's body.
- Components attached to it stay on the actor, attached to its parent.
- If **Target** is empty or the component was already removed when the node runs, nothing happens and an error is logged.
