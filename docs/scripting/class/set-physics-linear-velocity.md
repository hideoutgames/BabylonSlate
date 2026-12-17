---
node: physics.setLinearVelocity
---

# Set Physics Linear Velocity

Sets how fast an actor's Rigid Body moves.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Target | Actor Reference | Left unconnected the pin shows **Self** and uses the actor running the graph. |
| Velocity | Vector3 | World units per second. |
| Add To Current | Boolean | Adds **Velocity** to the body's current velocity instead of replacing it. |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- Only a Rigid Body whose motion type is Dynamic moves by its velocity.
- On a Static or Kinematic Rigid Body the node does nothing, and the first time it runs on each actor Play warns once, naming the node and the actor, in the **Output Log** and the **Preview Session Report**. A Kinematic body moves only where its location is set.
- From [**Event Begin Play**](event-begin-play.md) the node already acts on the actor's body, including on an actor spawned while the game runs.
- Gravity, damping and collisions keep acting on the body afterwards.
