---
node: scene-layer.setRenderTransformTranslation
---

# Set Render Transform Translation

Sets the render translation of a Scene Layer actor or component, keeping its other render transform values.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Target | Object Reference | A Scene Layer actor or one of its components. Left unconnected the pin shows **Self** and uses the object running the graph. |
| New Translation | Vector2 | Layer units, along the element's own axes. Default 0, 0. |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- A render transform changes only what is drawn: placement, size, the hit area and the location, rotation and scale scripts read stay as they were. See [Render Transform](../../scenes/scene-layers.md#render-transform).
- The change shows from the next frame; it never lays the layer out again.
- An **X** or **Y** that is not a finite number keeps its current value; the other one still applies. An object that is not on a Scene Layer is left unchanged. If **Target** is empty when the node runs, nothing happens and an error is logged.
