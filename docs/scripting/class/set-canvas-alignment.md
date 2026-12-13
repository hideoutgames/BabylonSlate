---
node: scene-layer.setCanvasAlignment
---

# Set Canvas Alignment

Sets which point of a Scene Layer actor its Position names, the point that stays put when its content resizes it.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Target | Actor Reference | A Scene Layer actor with no parent. Left unconnected the pin shows **Self** and uses the actor running the graph. |
| Alignment | Vector2 | A point of the actor's rectangle, as fractions from its top-left corner: 0.5, 0.5 is its centre. |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- Values are clamped to 0 to 1. The actor's Position is not changed, so an actor whose new Alignment point is elsewhere in its rectangle moves to put that point on its Position. See [Canvas and anchors](../../scenes/scene-layers.md#canvas-and-anchors).
- Alignment counts for panels, buttons, texts, boxes and other elements the layout sizes; a Sprite, Tilemap, Particle, mesh or group actor is placed by its origin.
- On an actor with a parent, or on anything that is not a Scene Layer actor, nothing happens and a warning is logged.
- The layer is laid out again on the next frame.
