---
node: actor.getSelf
---

# Get Self

Returns a reference to the object that is running this graph.

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Out | Actor Reference | The object running the graph, typed as the graph's own Class. |

## Notes

- Use it as the **Target** of other actor nodes to act on the actor that owns the graph.
- In a Class it is typed as that Class, so it connects to a pin for the Class or one of its parents without a [Cast to](cast-to.md). In a component Class it is the component, not its actor.
- In a [Scene Script or Scene Layer Script](../scene-scripts.md) it is the Scene, or this copy of the layer: wire it to [Remove Scene Layer](remove-scene-layer.md) to close the layer from its own script.
- In a [Behaviour Tree](../../assets/behaviour-tree.md) node and an [Animation Graph](../../assets/animation-graph.md) it is the actor that runs the tree or the graph.
