---
node: scene-layer.setRenderTransform
---

# Set Render Transform

Sets every value of the render transform of a Scene Layer actor or component.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Target | Object Reference | A Scene Layer actor or one of its components. Left unconnected the pin shows **Self** and uses the object running the graph. |
| Translation | Vector2 | Layer units, along the element's own axes. Default 0, 0. |
| Rotation | Float | Degrees, positive counter-clockwise. Default 0. |
| Scale | Vector2 | Default 1, 1. |
| Shear | Vector2 | Degrees, each limited to ±89. Default 0, 0. |
| Pivot | Vector2 | Fraction of the drawn rectangle: 0, 0 top-left, 1, 1 bottom-right. Default 0.5, 0.5. |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- A render transform changes only what is drawn: placement, size, the hit area and the location, rotation and scale scripts read stay as they were. See [Render Transform](../../scenes/scene-layers.md#render-transform).
- The change shows from the next frame; it never lays the layer out again.
- A value, or an **X** or **Y**, that is not a finite number keeps the current one.
- An object that is not on a Scene Layer is left unchanged. If **Target** is empty when the node runs, nothing happens and an error is logged.
