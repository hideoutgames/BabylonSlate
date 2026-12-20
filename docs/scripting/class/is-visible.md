---
node: component.isVisible
---

# Is Visible

True while the component draws, unless Set Visibility turned it off.

## Inputs

| Pin | Type |
| --- | --- |
| Target | ActorComponent Reference |

## Outputs

| Pin | Type |
| --- | --- |
| Visible | Bool |

## Notes

- Reads what [Set Visibility](set-visibility.md) set; a component is visible until then.
- A component of a hidden actor still reports true: see [Is Actor Hidden in Game](is-actor-hidden-in-game.md).
- On a 2D component it reads its own [Visibility](../../scenes/scene-layers.md#visibility): true while it is Visible or Not Hit-Testable.
