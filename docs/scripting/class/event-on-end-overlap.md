---
node: flow.event.endOverlap
---

# Event On End Overlap

Runs when the actor's collider stops overlapping another actor it was overlapping.

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Out | Exec |  |
| Instigator | Actor Reference | The other actor in the overlap. |

## Notes

- Pairs with [**Event On Begin Overlap**](event-on-begin-overlap.md), and needs **Generate Overlap Events** on in **Actor Defaults** (on by default).
- Runs after the physics step that found the change. Physics steps at a fixed rate, not once per frame, so a frame can run several steps or none. See [Physics](../../physics/index.md#physics-steps-and-frames).
- Also runs when the other actor is destroyed, unloaded with its streamed Scene, moved away or has its collision turned off while overlapping. When it was destroyed, **Instigator** refers to it but is no longer valid, so even its name is gone: check it with **Is Valid** before you use it.
- Belongs to a **Collider** component on an Actor.
