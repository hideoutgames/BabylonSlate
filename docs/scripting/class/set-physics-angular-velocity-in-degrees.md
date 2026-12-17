---
node: physics.setAngularVelocity
---

# Set Physics Angular Velocity In Degrees

Sets how fast an actor's Rigid Body spins.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Target | Actor Reference | Left unconnected the pin shows **Self** and uses the actor running the graph. |
| Angular Velocity | Vector3 | Degrees per second about each world axis. |
| Add To Current | Boolean | Adds **Angular Velocity** to the current spin instead of replacing it. |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- Only a Rigid Body whose motion type is Dynamic spins by its angular velocity.
- On a Static or Kinematic Rigid Body the node does nothing, and the first time it runs on each actor Play warns once, naming the node and the actor, in the **Output Log** and the **Preview Session Report**. A Kinematic body moves only where its location is set.
- In a 2D project only the Z value turns the body.
