---
node: transform.setWorldLocation
---

# Set Actor World Location

Moves an actor to a location in the world, even when it is attached to a parent.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Target | Actor Reference |  |
| Location | Vector3 |  |
| Teleport | Bool | Off, a Kinematic Rigid Body is taken there by the next physics step, and pushes what is in its way. On, it is put there. Off by default. |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- Leave **Target** unconnected to use the actor running the graph; the pin shows **Self**.
- An attached actor stays attached: the node writes the location relative to its parent that puts it there, and it moves with the parent from then on. [Set Actor Location](set-actor-location.md) sets the location relative to the parent instead.
- For a Scene Layer actor that sits directly on its layer, the location is its place on the layer's canvas, as for [Set Actor Location](set-actor-location.md). To put it at a place on the screen, such as a hit location or a child's world location, pass that through [Drawn to Canvas Location](drawn-to-canvas-location.md) first.
- A value that is not a finite number changes nothing, and so does a parent scaled to 0 on an axis.
- If **Target** is connected to a reference that is empty when the node runs, nothing happens and an error is logged.
- With **Teleport** on, a Kinematic body and those of the actors attached to it push nothing and carry nothing there, however far it is, and the actor is drawn there at once. A Dynamic body is put there either way and keeps its velocity. See [Moving a Kinematic body](../../physics/index.md#moving-a-kinematic-body).
