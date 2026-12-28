---
node: transform.getComponentWorldTransform
---

# Get Component World Transform

Returns the component's transform in the world.

## Inputs

| Pin | Type |
| --- | --- |
| Target | ActorComponent Reference |

## Outputs

| Pin | Type |
| --- | --- |
| World Transform | Transform |

## Notes

- The transform is in the world, including its actor's and parent components' transforms.
- Includes any change Tweens, Timelines and [Set Component World Transform](set-component-world-transform.md) made.
- For a component of a Scene Layer actor, this is measured from the actor's place on the layer's canvas, as [Get Actor World Location](get-actor-world-location.md) returns it, not from where its anchors draw it.
- If **Target** is empty, the node returns the default value and logs an error.
