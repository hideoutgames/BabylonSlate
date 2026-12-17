---
node: scene-layer.setSlotAlignment
---

# Set Slot Alignment

Sets where a Scene Layer actor or 2D component sits in the cell its parent gives it.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Target | Object Reference | A Scene Layer actor or a 2D component. Left unconnected the pin shows **Self** and uses the object running the graph. |
| Horizontal Alignment | String | `left`, `center`, `right` or `fill`. |
| Vertical Alignment | String | `top`, `center`, `bottom` or `fill`. |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- **Fill** sizes the element to its cell less its slot Padding; it never stretches text or controls. See [Elements inside elements](../../scenes/scene-layers.md#elements-inside-elements).
- A value that is not one of the names leaves that alignment as it was. A typed one shows a warning in **Compiler Results**; a wired one writes a warning to the **Output Log** the first time it runs.
- The layer is laid out again on the next frame. If **Target** is empty when the node runs, nothing happens and an error is logged.
