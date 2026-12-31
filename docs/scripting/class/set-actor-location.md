---
node: transform.setLocation
---

# Set Actor Location

Moves an actor to a new location.

## Inputs

| Pin | Type |
| --- | --- |
| In | Exec |
| Target | Actor Reference |
| Location | Vector3 |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- Leave **Target** unconnected to use the actor running the graph; the pin shows **Self**.
- The location is in world units. For an attached actor, it is relative to the parent; [Set Actor World Location](set-actor-world-location.md) places it in the world instead.
- For a Scene Layer actor that sits directly on its layer, the location is its place on the layer's canvas; its anchors then move it for the screen. Setting the location [Get Actor Location](get-actor-location.md) returns leaves it where it is. See [Canvas and anchors](../../scenes/scene-layers.md#canvas-and-anchors).
- A Kinematic Rigid Body pushes the Dynamic bodies in its way, as fast as it moves. For a jump, use [Teleport](teleport.md). See [Moving a Kinematic body](../../physics/index.md#moving-a-kinematic-body).
- A value that is not a finite number changes nothing.
- If **Target** is connected to a reference that is empty when the node runs, nothing happens and an error is logged.
