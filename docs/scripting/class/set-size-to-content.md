---
node: scene-layer.setSizeToContent
---

# Set Size To Content

Turns Size To Content on or off for a Scene Layer panel, button, texture or material.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Target | Object Reference | A Scene Layer actor or a 2D component. Left unconnected the pin shows **Self** and uses the object running the graph. |
| Size To Content | Boolean | On: the element takes the size of its children and Padding instead of its own Width and Height. |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- Only panels, buttons, textures, materials and Post Processing Panels size to their content. See [Elements inside elements](../../scenes/scene-layers.md#elements-inside-elements).
- The layer is laid out again on the next frame. If **Target** is empty when the node runs, nothing happens and an error is logged.
