---
node: physics.setLockRotation
---

# Set Lock Rotation

Locks or frees an actor's Rigid Body's rotation about the world X, Y and Z axes, so it cannot turn about a locked axis.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Target | Actor Reference | Left unconnected the pin shows **Self** and uses the actor running the graph. |
| X | Boolean | On locks the world X axis. Off by default. |
| Y | Boolean | On locks the world Y axis. Off by default. |
| Z | Boolean | On locks the world Z axis. Off by default. |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- Sets the **Lock Rotation** of the actor's first [Rigid Body](../../components/rigid-body.md) component and does nothing without one. Every axis is set, so an unconnected pin left off frees its axis.
- A locked axis holds the body where it is when the lock takes effect: gravity, forces, impulses and collisions no longer turn it about that axis. Setting the actor's location or rotation still moves it.
- Only a Dynamic Rigid Body is affected.
- In a 2D project only Z turns the body; X and Y do nothing.
