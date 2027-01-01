---
node: flow.event.hit
---

# Event On Hit

Runs on each physics step that the actor's collider touches another solid collider.

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Out | Exec |  |
| Hit Result | HitResult | Contact details: the location, normal and other actor. |
| Other Actor | Actor Reference | The actor that this collider touched. |
| Location | Vector3 | World position of the contact. |
| Normal | Vector3 | Contact normal, pointing from this actor towards the other one. |

## Notes

- Runs on both actors involved, and needs **Generate Hit Events** on in **Actor Defaults** (on by default).
- Colliders set to **Is Trigger** raise overlap events instead.
- A body at rest still touches what it lies on, so this event keeps running for it, in every physics step and for each of its Colliders that touches. A table on four legs runs it four times a step and its floor once more, so a hundred tables run it 500 times. Turn off **Generate Hit Events** on actors that do not need it.
- Physics steps at a fixed rate, not once per frame, so one frame can run this event several times for the same pair, or not at all. See [Physics](../../physics/index.md#physics-steps-and-frames).
- Belongs to a **Collider** component on an Actor.
