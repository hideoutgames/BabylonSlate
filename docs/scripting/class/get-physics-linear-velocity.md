---
node: physics.getLinearVelocity
---

# Get Physics Linear Velocity

Returns how fast an actor's Rigid Body is moving.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Target | Actor Reference | Left unconnected the pin shows **Self** and uses the actor running the graph. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Velocity | Vector3 | World units per second, at the body's centre of mass. |

## Notes

- Returns a zero vector when the actor has no physics body that moves. An actor whose [Movement](../../components/movement.md) moves its own capsule returns the speed of that capsule, without a Rigid Body too.
- A Kinematic body that a script places with [**Set Actor Location**](set-actor-location.md) returns zero: it is put at each new place and has no speed of its own.
