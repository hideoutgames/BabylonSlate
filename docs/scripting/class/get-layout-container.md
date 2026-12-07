---
node: scene-layer.getLayoutContainer
---

# Get Layout Container

Returns the padding a Scene Layer actor or 2D component keeps around its children, whether it sizes itself to them and how it clips them.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Target | Object Reference | A Scene Layer actor or a 2D component. Left unconnected the pin shows **Self** and uses the object running the graph. |

## Outputs

| Pin | Type |
| --- | --- |
| Padding | Vector4 |
| Size To Content | Boolean |
| Clipping | String |

## Notes

- **Padding** is Left (x), Top (y), Right (z) and Bottom (w), in layer units. On a layout box it is the box's own Padding.
- **Size To Content** applies to panels, buttons, textures, materials and Post Processing Panels. On an actor whose top component is one of them, it reads the setting of that one element, stored on the actor or on the component. See [Elements inside elements](../../scenes/scene-layers.md#elements-inside-elements).
- **Clipping** is the stored setting: `inherit`, `overflow` (Allow Overflow) or `clip`. See [Clipping](../../scenes/scene-layers.md#clipping).
