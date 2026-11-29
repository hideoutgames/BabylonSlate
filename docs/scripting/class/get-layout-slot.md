---
node: scene-layer.getLayoutSlot
---

# Get Layout Slot

Returns the slot that places a Scene Layer actor or 2D component in its parent.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Target | Object Reference | A Scene Layer actor or a 2D component. Left unconnected the pin shows **Self** and uses the object running the graph. |

## Outputs

| Pin | Type |
| --- | --- |
| Horizontal Alignment | String |
| Vertical Alignment | String |
| Margin | Vector4 |
| Size | String |
| Fill Weight | Float |

## Notes

- Alignments read `left`, `center`, `right` or `fill` and `top`, `center`, `bottom` or `fill`; **Size** reads `auto` or `fill`.
- **Margin** is Left (x), Top (y), Right (z) and Bottom (w), in layer units.
- A value the element does not set reads as its parent's default: Fill, Fill and Auto in a Vertical, Horizontal or Scroll Box, Center and Center elsewhere. See [Elements inside elements](../../scenes/scene-layers.md#elements-inside-elements).
- An object that is not a Scene Layer actor or a 2D component reads nothing.
