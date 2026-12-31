---
node: physics.setLockPosition
---

# Set Lock Position

Locks or frees an actor's Rigid Body along the world X, Y and Z axes, so it cannot move along a locked axis.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Target | Actor Reference | Left unconnected the pin shows **Self** and uses the actor running the graph. |
| X | Bool | On locks the world X axis. Off by default. |
| Y | Bool | On locks the world Y axis. Off by default. |
| Z | Bool | On locks the world Z axis. Off by default. |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- Sets the **Lock Position** of the actor's first [Rigid Body](../../components/rigid-body.md) component and does nothing without one. Every axis is set, so an unconnected pin left off frees its axis.
- A locked axis holds the body where it is when the lock takes effect: gravity, forces, impulses and collisions no longer move it along that axis. Setting the actor's location or rotation still moves it.
- In a 3D project the lock holds the actor's origin, in a 2D project the body's centre of mass. The two differ when the Colliders sit to one side of the origin: a 2D actor that is free to turn then still swings around that centre.
- Only a Dynamic Rigid Body is affected.
- In a 2D project X and Y are the plane's axes and Z does nothing.
