---
node: scene-layer.getCanvasSlot
---

# Get Canvas Slot

Returns the anchors and Alignment of a Scene Layer actor that sits directly on its layer.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Target | Actor Reference | A Scene Layer actor with no parent. Left unconnected the pin shows **Self** and uses the actor running the graph. |

## Outputs

| Pin | Type |
| --- | --- |
| Anchor Min | Vector2 |
| Anchor Max | Vector2 |
| Alignment | Vector2 |

## Notes

- Values are fractions from 0 to 1, X from the left and Y from the top: of the layer's canvas for the anchors, of the actor's own rectangle for **Alignment**. See [Canvas and anchors](../../scenes/scene-layers.md#canvas-and-anchors).
- An actor that sets no anchors reads the canvas's **Root Pivot** point for both. Any other object, a child actor included, reads the canvas's centre and an **Alignment** of 0.5, 0.5.
