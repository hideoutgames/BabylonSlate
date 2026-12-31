---
node: scene-layer.setSizeToContent
---

# Set Size to Content

Turns Size to Content on or off for a Scene Layer panel, button, texture or material.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Target | Object Reference | A Scene Layer actor or a 2D component. Left unconnected the pin shows **Self** and uses the object running the graph. |
| Size to Content | Bool | On: the element takes the size of its children and Content Padding instead of its own Width and Height. |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- Only panels, buttons, textures, materials, Background Blurs and Post-Processing Panels size to their content. See [Elements inside elements](../../scenes/scene-layers.md#elements-inside-elements).
- On an actor whose top component is a panel, button, texture or material, the actor and that component are one element: the setting is written to the component, and [Get Layout Container](get-layout-container.md) on either reads the same value.
- An element with nothing inside it keeps its own size until it holds something.
- A panel, button, Background Blur or Post-Processing Panel placed inside another element (or an actor whose top component is one) has no size of its own: its content and Content Padding always size it, so on it this node changes nothing. It works on a free one, and on a texture or material anywhere.
- The layer is laid out again on the next frame. If **Target** is empty when the node runs, nothing happens and an error is logged.
