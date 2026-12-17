---
node: scene-layer.getRenderTransform
---

# Get Render Transform

Returns the render transform of a Scene Layer actor or component.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Target | Object Reference | A Scene Layer actor or one of its components. Left unconnected the pin shows **Self** and uses the object running the graph. |

## Outputs

| Pin | Type |
| --- | --- |
| Translation | Vector2 |
| Rotation | Float |
| Scale | Vector2 |
| Shear | Vector2 |
| Pivot | Vector2 |

## Notes

- An object with no render transform, or one that is not on a Scene Layer, returns the defaults: Translation 0, 0, Rotation 0, Scale 1, 1, Shear 0, 0 and Pivot 0.5, 0.5.
- A connected **Target** that is empty returns the same defaults and logs an error.
- A render transform changes only what is drawn: placement, size, the hit area and the location, rotation and scale scripts read stay as they were. See [Render Transform](../../scenes/scene-layers.md#render-transform).
