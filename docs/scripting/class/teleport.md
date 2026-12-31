---
node: transform.teleport
---

# Teleport

Moves and turns the actor at once, without sweeping through what lies between.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Target | Actor Reference |  |
| Dest Location | Vector3 |  |
| Dest Rotation | Rotator |  |
| Reset Velocity | Bool | Stop a physics body's movement as it arrives. |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- Leave **Target** unconnected to use the actor running the graph; the pin shows **Self**.
- Location and rotation are relative to the parent for an attached actor, as [Set Actor Location](set-actor-location.md) is.
- A physics body keeps its velocity unless **Reset Velocity** is on. A [Movement](../../components/movement.md) character without a Dynamic Rigid Body keeps its velocity either way: call its **Stop Immediately** too, or a character that respawns from a fall goes on falling as fast.
- Play draws moving actors smoothly between frames. A teleported actor skips that smoothing and is drawn at its destination at once, so use **Teleport** rather than [Set Actor Location](set-actor-location.md) for an instant move such as a respawn.
- If **Target** is empty when the node runs, nothing happens and an error is logged.
