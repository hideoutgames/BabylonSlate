---
node: scene-layer.getCanvasPosition
---

# Get Canvas Position

Returns where layout placed a Scene Layer actor for the current screen, after its anchors: the centre and size of its rectangle.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Target | Actor Reference | A Scene Layer actor. Left unconnected the pin shows **Self** and uses the actor running the graph. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Position | Vector2 | The centre of the actor's laid-out rectangle, in layer units. |
| Size | Vector2 | The width and height of that rectangle, in layer units. For a turned actor, those of the upright rectangle around it. |

## Notes

- This is where the actor is on screen. [Get Actor Location](get-actor-location.md) on an actor that sits directly on its layer reads its place on the canvas instead, the place [Set Actor Location](set-actor-location.md) writes. The two differ when the screen's shape differs from the canvas and the anchors move or stretch the actor, or when its **Alignment** is not its centre. See [Canvas and anchors](../../scenes/scene-layers.md#canvas-and-anchors).
- [Canvas to Drawn Location](canvas-to-drawn-location.md) and [Drawn to Canvas Location](drawn-to-canvas-location.md) convert any place between the two.
- Any actor on a layer has a laid-out rectangle, a child actor included; its position is in the layer's space, not its parent's.
- The values are from the layer's latest layout. A text, size, slot setting, anchor, [Visibility](../../scenes/scene-layers.md#visibility) or component property a graph set earlier in this frame is laid out first; a move in this frame shows after the layer is laid out again.
- Returns zero for an actor on no layer, or before its layer's first layout.
