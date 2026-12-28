---
node: scene-layer.canvasToDrawnLocation
---

# Canvas to Drawn Location

Returns where the current screen draws a place on a Scene Layer's canvas, after an actor's anchors.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Target | Actor Reference | The Scene Layer actor whose anchors and **Alignment** apply. Left unconnected the pin shows **Self** and uses the actor running the graph. |
| Canvas Location | Vector3 | A place on the canvas, such as the actor's own location from [Get Actor World Location](get-actor-world-location.md). |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Drawn Location | Vector3 | Where that place is drawn, in layer units. |

## Notes

- Use it to start a [Line Trace](line-trace.md) at an actor directly on the layer, or to compare its location with a child actor's, a component's or a hit's. Those are all where they are drawn, while the location of an actor directly on the layer is its place on the canvas.
- [Drawn to Canvas Location](drawn-to-canvas-location.md) is the exact reverse.
- The place moves with **Target** as a component attached to it would: a point anchor moves it by as much as it moves the actor, and an anchor that scales the actor, as it does a stretched image, spreads places about the actor by the same amount. Z stays as it is.
- A child actor is already where it is drawn, so for one the node returns the location unchanged. So it does when the anchors move nothing, as on a screen of the canvas's shape.
- For an actor that is not in a Scene Layer the node returns the location unchanged and logs a warning once.
- In [Event On Hit](event-on-hit.md) and [Event On Begin Overlap](event-on-begin-overlap.md), an actor that physics has just moved can read its own location as the drawn one already, and converting that moves it twice; read [Get Component World Location](get-component-world-location.md) of its Collider there instead, which is always where it is drawn.
- The layer is laid out first, so a move the graph made earlier in this frame counts.
- The layer's [Layer Camera](../../scenes/scene-layers.md#move-the-layer-camera) changes neither place: it moves and zooms the view of the layer.
- Returns zero, and logs an error, when **Target** is connected to an empty reference.
- See [Canvas and anchors](../../scenes/scene-layers.md#convert-between-the-two-places).
