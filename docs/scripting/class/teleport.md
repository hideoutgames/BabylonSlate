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
| Reset Velocity | Bool | Stop the actor's movement as it arrives: a physics body's, and a Movement character's. |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- Leave **Target** unconnected to use the actor running the graph; the pin shows **Self**.
- Location and rotation are relative to the parent for an attached actor, as [Set Actor Location](set-actor-location.md) is.
- A physics body, and a [Movement](../../components/movement.md) character, keeps its velocity unless **Reset Velocity** is on. Turn it on for a respawn, or a character that fell goes on falling as fast. A Movement character still follows its input: call its **Stop Immediately** to clear that too.
- A Movement character put into the air falls there, and cannot jump until it lands: the ground it left counts no more, not even for **Coyote Time**. A Teleport that only turns it, or leaves it where it is, changes nothing there.
- A Kinematic Rigid Body, and each one attached to it, appears at the new place without pushing what lies between, and leaves what stood on it behind.
- Play draws moving actors smoothly between frames. A teleported actor skips that smoothing and is drawn at its destination at once, so use **Teleport**, or the **Teleport** checkbox of [Set Actor Location](set-actor-location.md), for an instant move such as a respawn.
- If **Target** is empty when the node runs, nothing happens and an error is logged.
