---
node: scene-layer.setClipping
---

# Set Clipping

Sets whether a Scene Layer container draws its children outside its rectangle.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Target | Object Reference | A Scene Layer actor or a 2D component. Left unconnected the pin shows **Self** and uses the object running the graph. |
| Clipping | String | `inherit` (Inherit), `overflow` (Allow Overflow) or `clip` (Clip). |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- **Clip** draws everything the container holds only inside its rectangle; **Allow Overflow** lets it draw outside; **Inherit** follows the container that holds this one, and allows overflow at the top. See [Clipping](../../scenes/scene-layers.md#clipping).
- Scroll Boxes, Mask Panels and virtualized lists and grids always clip, so the node changes nothing on them. On an actor whose root is a layout box, target the box component.
- Any other value is ignored. A typed one shows a warning in **Compiler Results**; a wired one writes a warning to the **Output Log** the first time it runs. The layer is laid out again on the next frame. If **Target** is empty when the node runs, nothing happens and an error is logged.
