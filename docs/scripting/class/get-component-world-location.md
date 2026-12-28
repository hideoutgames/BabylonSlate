---
node: transform.getComponentWorldLocation
---

# Get Component World Location

Returns the component's location in the world.

## Inputs

| Pin | Type |
| --- | --- |
| Target | ActorComponent Reference |

## Outputs

| Pin | Type |
| --- | --- |
| World Location | Vector3 |

## Notes

- The location is in the world, including its actor's and parent components' transforms.
- Includes any change Tweens, Timelines and [Set Component World Location](set-component-world-location.md) made.
- In a Scene Layer, this is where the component is drawn, its actor's anchors' move included, while the location of an actor directly on the layer is its place on the canvas. [Drawn to Canvas Location](drawn-to-canvas-location.md) and [Canvas to Drawn Location](canvas-to-drawn-location.md) move between the two.
- If **Target** is empty, the node returns the default value and logs an error.
