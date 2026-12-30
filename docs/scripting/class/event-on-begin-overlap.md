---
node: flow.event.beginOverlap
---

# Event On Begin Overlap

Runs when the actor's collider starts overlapping another actor that it does not block.

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Out | Exec |  |
| Instigator | Actor Reference | The other actor in the overlap. |

## Notes

- Needs **Generate Overlap Events** on in **Actor Defaults** (on by default), and two colliders that overlap instead of blocking: at least one has **Is Trigger** on, or a [Collision Response](../../physics/collision.md#collision-layers) of **Overlap** to the other's layer. Neither may ignore the other.
- An overlap that already exists when Play starts also runs this event.
- Runs after the physics step that found the change. Physics steps at a fixed rate, not once per frame, so a frame can run several steps or none. See [Physics](../../physics/index.md#physics-steps-and-frames).
- Belongs to a **Collider** component on an Actor.
