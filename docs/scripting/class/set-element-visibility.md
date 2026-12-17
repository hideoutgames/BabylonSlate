---
node: scene-layer.setVisibility
---

# Set Element Visibility

Sets the Visibility of a Scene Layer actor or 2D component: whether it draws, keeps its place in the layout and takes input.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Target | Object Reference | A Scene Layer actor or a 2D component. Left unconnected the pin shows **Self** and uses the object running the graph. |
| Visibility | String | `visible` (Visible), `collapsed` (Collapsed), `hidden` (Hidden), `hitTestInvisible` (Not Hit-Testable (Self And All Children)) or `selfHitTestInvisible` (Not Hit-Testable (Self Only)). |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- **Collapsed** hides the element and gives up its place, so the elements beside it close the gap; **Hidden** hides it and keeps its place. Both hide everything it holds. The two Not Hit-Testable states draw it but let taps and clicks pass through, and keep focus away. See [Visibility](../../scenes/scene-layers.md#visibility).
- [Set Actor Hidden In Game](set-actor-hidden-in-game.md) and [Set Visibility](set-visibility.md) still work on Scene Layer elements: hiding sets Collapsed, showing sets Visible.
- Any other value, or a target that is not a Scene Layer actor or 2D component, changes nothing. A typed value it does not know shows a warning in **Compiler Results**; a wired one writes a warning to the **Output Log** the first time it runs. The layer is laid out again on the next frame. If **Target** is empty when the node runs, nothing happens and an error is logged.
