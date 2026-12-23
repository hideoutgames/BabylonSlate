---
node: scene-layer.setSlotSize
---

# Set Slot Size

Sets whether a Scene Layer actor or 2D component in a stack takes its own size or a share of the space left.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Target | Object Reference | A Scene Layer actor or a 2D component. Left unconnected the pin shows **Self** and uses the object running the graph. |
| Size | String | `auto` takes the size the element asks for along the stack; `fill` shares the space the Auto children leave. |
| Fill Weight | Float | The share a Fill element takes against the other Fill elements. Defaults to 1. |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- Only a Vertical, Horizontal or Scroll Box reads **Size** and **Fill Weight**; other parents keep them for when the element moves into one. Until then, [Get Layout Slot](get-layout-slot.md) reads `auto` and 1. See [Elements inside elements](../../scenes/scene-layers.md#elements-inside-elements).
- A **Size** that is not `auto` or `fill` leaves it as it was. A typed one shows a warning in **Compiler Results**; a wired one writes a warning to the **Output Log** the first time it runs.
- The layer is laid out again on the next frame. If **Target** is empty when the node runs, nothing happens and an error is logged.
