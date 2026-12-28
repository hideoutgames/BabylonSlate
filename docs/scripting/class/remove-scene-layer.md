---
node: scene-layer.remove
---

# Remove Scene Layer

Removes a Scene Layer and all of its actors.

## Inputs

| Pin | Type |
| --- | --- |
| In | Exec |
| Target | SceneLayer Reference |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- Does nothing to a layer that is already gone, but a **Target** that was removed logs an error, as any node given a destroyed object does.
- The layer a [Layer Component](../../components/layer-component.md) shows belongs to the component: the node leaves it alone and logs a warning. Change **Source** or remove the component instead.
- When a graph removes the layer it runs on, the nodes wired after this one still run in the same frame, but nodes that act on that layer's own actors do nothing. The graph ends at its next waiting node, such as [**Delay**](delay.md).
