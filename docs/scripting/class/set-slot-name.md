---
node: scene-layer.setSlotName
---

# Set Slot Name

Sets which 2D Named Slot of its parent actor a Scene Layer actor goes into.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Target | Object Reference | A Scene Layer actor. Left unconnected the pin shows **Self** and uses the object running the graph. |
| Slot Name | String | The **Slot Name** of a [2D Named Slot](../../components/2d-named-slot.md) on the parent actor. Empty goes back to Default. |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- Names are compared exactly. A name the parent has no Named Slot for places the actor where Default does: in the parent's box, or its rectangle.
- Works the same on an actor spawned while the game runs, once it has a parent.
- A 2D component has no Slot Name: on one, the node does nothing.
- The layer is laid out again on the next frame. If **Target** is empty when the node runs, nothing happens and an error is logged.
