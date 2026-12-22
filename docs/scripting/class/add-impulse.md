---
node: physics.addImpulse
---

# Add Impulse

Applies an instant push to an actor's dynamic Rigid Body.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Target | Actor Reference | Left unconnected the pin shows **Self** and uses the actor running the graph. |
| Impulse | Vector3 |  |
| Strength | Float | Multiplies the impulse. Defaults to 1. |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- The push is **Impulse** multiplied by **Strength**, applied at the body's centre of mass in world directions.
- Nothing happens unless the actor has a Rigid Body whose motion type is Dynamic, or a [Movement](../../components/movement.md) component that moves its own capsule.
- On a Static or Kinematic Rigid Body the node does nothing, and the first time it runs on each actor Play warns once, naming the node and the actor, in the **Output Log** and the **Preview Session Report**. A Kinematic body moves only where its location is set.
- From [**Event Begin Play**](event-begin-play.md) the node already acts on the actor's body, including on an actor spawned while the game runs. An actor that the same **Event Tick** has just spawned gets the push right after its Begin Play, in the same frame.
- On a Movement actor without a Dynamic Rigid Body, the push changes Movement's velocity by **Impulse** × **Strength** divided by the mass (1, or a Kinematic Rigid Body's **Mass**). Movement then moves the actor with collision and its own gravity.
- On a Movement actor with a Dynamic Rigid Body, the push moves the body, and Movement slows it down.
- If **Target** is connected to a reference that is empty when the node runs, nothing happens and an error is logged.
