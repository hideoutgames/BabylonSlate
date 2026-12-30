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
| Size to Content | Bool |
| Clipping | String |

## Notes

- **Padding** is Left (x), Top (y), Right (z) and Bottom (w), in pixels. It is the element's **Content Padding** in the **Inspector**; on a layout box, or an actor whose children a layout box at its top places, the box's own.
- **Size to Content** applies to panels, buttons, textures, materials, Background Blurs and Post-Processing Panels. On an actor whose top component is one of them, it reads the setting of that one element, stored on the actor or on the component. A panel, button, Background Blur or Post-Processing Panel placed inside another element (or such an actor) is always its content, so it reads true there. See [Elements inside elements](../../scenes/scene-layers.md#elements-inside-elements).
- **Clipping** is the stored setting: `inherit`, `overflow` (Allow Overflow) or `clip`. See [Clipping](../../scenes/scene-layers.md#clipping).
