---
node: transform.getComponentRelativeLocation
---

# Get Component Relative Location

Returns the component's location relative to the component it is attached to, or to its actor.

## Inputs

| Pin | Type |
| --- | --- |
| Target | ActorComponent Reference |

## Outputs

| Pin | Type |
| --- | --- |
| Relative Location | Vector3 |

## Notes

- The location is relative to the component it is attached to, or to its actor for a component attached to none.
- Includes any change Tweens, Timelines and [Set Component Relative Location](set-component-relative-location.md) made.
- In a Scene Layer it is relative to its actor where that is drawn, so an anchor's move leaves it as it is. [Canvas to Drawn Location](canvas-to-drawn-location.md) converts between a layer actor's two places.
- If **Target** is empty, the node returns the default value and logs an error.
