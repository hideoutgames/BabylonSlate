---
node: physics.getMovementBase
---

# Get Movement Base

Returns the actor and the component that an actor with Movement stands on.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Target | Actor Reference | The actor with a [Movement](../../components/movement.md) component. Left unconnected the pin shows **Self** and uses the actor running the graph. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Actor | Actor Reference | The actor it stands on, whether that moves or not. Empty in the air. |
| Component | ActorComponent Reference | The component whose collision it stands on, such as a [Collider](../../components/collider.md) or a Mesh. Empty in the air. |

## Notes

- It answers for the last physics step, as **Is Grounded** does.
- Both are empty in the air, in movement without gravity, and for an actor without Movement.
- An actor attached to a body can add its shapes to it. Standing on one of those returns the attached actor.
- Beside a Dynamic Rigid Body, Movement knows the body it stands on and not which of its shapes. **Component** is then empty when the body has several shapes, and **Actor** is the one that has the Rigid Body.
- [Moving ground](../../physics/movement.md#moving-ground) carries the actor by itself: you need no graph for that.

## Related

- [Movement](../../components/movement.md)
- [Event On Movement Landed](event-on-movement-landed.md)
