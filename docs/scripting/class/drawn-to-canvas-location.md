---
node: scene-layer.drawnToCanvasLocation
---

# Drawn to Canvas Location

Returns the place on a Scene Layer's canvas that the current screen draws at a location, before an actor's anchors.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Target | Actor Reference | The Scene Layer actor whose anchors and **Alignment** apply. Left unconnected the pin shows **Self** and uses the actor running the graph. |
| Drawn Location | Vector3 | A drawn place in layer units, such as a trace's hit location or a child actor's world location. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Canvas Location | Vector3 | The place on the canvas, which [Set Actor Location](set-actor-location.md) takes. |

## Notes

- Use it to put an actor that sits directly on its layer at a drawn place: pass the converted location to [Set Actor Location](set-actor-location.md), which writes the actor's place on the canvas.
- [Canvas to Drawn Location](canvas-to-drawn-location.md) is the exact reverse.
- The place moves with **Target** as a component attached to it would: a point anchor moves it by as much as it moves the actor, and an anchor that scales the actor, as it does a stretched image, spreads places about the actor by the same amount. Z stays as it is.
- A child actor is already where it is drawn, so for one the node returns the location unchanged. So it does when the anchors move nothing, as on a screen of the canvas's shape.
- For an actor that is not in a Scene Layer the node returns the location unchanged and logs a warning once.
- In [Event On Hit](event-on-hit.md) and [Event On Begin Overlap](event-on-begin-overlap.md), an actor that physics has just moved can read its own location as the drawn one already, so there it needs this node to become its place on the canvas; [Get Component World Location](get-component-world-location.md) of its Collider is always where it is drawn.
- The layer is laid out first, so a move the graph made earlier in this frame counts.
- The layer's [Layer Camera](../../scenes/scene-layers.md#move-the-layer-camera) changes neither place: it moves and zooms the view of the layer.
- Returns zero, and logs an error, when **Target** is connected to an empty reference.
- See [Canvas and anchors](../../scenes/scene-layers.md#convert-between-the-two-places).
