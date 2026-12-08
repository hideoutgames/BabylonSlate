---
node: scene-layer.getVisibility
---

# Get Element Visibility

Returns the Visibility of a Scene Layer actor or 2D component.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Target | Object Reference | A Scene Layer actor or a 2D component. Left unconnected the pin shows **Self** and uses the object running the graph. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Visibility | String | `visible`, `collapsed`, `hidden`, `hitTestInvisible` or `selfHitTestInvisible`. |

## Notes

- It reads the element's own setting, not its parents': a Visible element inside a Collapsed one still returns `visible`. See [Visibility](../../scenes/scene-layers.md#visibility).
- Any other target returns `visible`.
