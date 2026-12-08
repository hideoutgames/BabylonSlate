---
node: scene-layer.setCanvasAnchors
---

# Set Canvas Anchors

Sets which points of the layer a Scene Layer actor follows when the screen is a different shape from the canvas.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Target | Actor Reference | A Scene Layer actor with no parent. Left unconnected the pin shows **Self** and uses the actor running the graph. |
| Anchor Min | Vector2 | Where the anchors start, as fractions of the canvas from its top-left corner. |
| Anchor Max | Vector2 | Where the anchors end. On an axis where it is larger than **Anchor Min**, the actor stretches between them. |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- Values are clamped to 0 to 1, and **Anchor Max** is raised to **Anchor Min** where it is smaller. See [Canvas and anchors](../../scenes/scene-layers.md#canvas-and-anchors).
- The actor's Position stays its place on the design canvas; the anchors decide how that place follows the screen.
- On an actor with a parent, or on anything that is not a Scene Layer actor, nothing happens and a warning is logged: a child follows its parent.
- The layer is laid out again on the next frame.
