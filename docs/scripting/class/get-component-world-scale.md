---
node: transform.getComponentWorldScale
---

# Get Component World Scale

Returns the component's scale in the world.

## Inputs

| Pin | Type |
| --- | --- |
| Target | ActorComponent Reference |

## Outputs

| Pin | Type |
| --- | --- |
| World Scale | Vector3 |

## Notes

- The scale is in the world, including its actor's and parent components' transforms.
- Includes any change Tweens, Timelines and [Set Component World Scale](set-component-world-scale.md) made.
- For a component of a Scene Layer actor, the actor counts as its layer's canvas places it, not as its anchors draw it.
- If **Target** is empty, the node returns 1 on every axis and logs an error.
