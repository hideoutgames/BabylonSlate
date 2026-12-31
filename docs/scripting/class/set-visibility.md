---
node: component.setVisibility
---

# Set Visibility

Shows or hides what the component draws. It keeps its place, so attached components follow it; Propagate to Children applies the same to them.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Target | ActorComponent Reference |  |
| New Visibility | Bool | True shows what the component draws, false hides it. |
| Propagate to Children | Bool | Also set every component attached below this one. |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- A hidden component keeps its place, so components attached to it still follow it and stay visible unless **Propagate to Children** is on.
- Hiding a mesh, sprite, tilemap or text applies at once, also while its actor loads something new, such as a Mesh or a Material. Showing it again then waits for that, so a look you replaced while it was hidden never shows.
- Hiding a light component of any kind turns its light off, and hiding an Outline component removes the outline.
- A hidden [Particle](../../components/particle.md) component draws nothing and emits nothing new until it shows again. Its effect runs on meanwhile. Particles that run on the GPU hold still while hidden and go on from there, except after a time longer than they live, when they are gone.
- Collision, sound and physics are unchanged.
- [Set Actor Hidden in Game](set-actor-hidden-in-game.md) hides a whole actor.
- On a 2D component it sets its [Visibility](../../scenes/scene-layers.md#visibility): false is Collapsed, which also hides the components attached beneath it, true is Visible. [Set Element Visibility](set-element-visibility.md) sets any of the five states.
- If **Target** is empty when the node runs, nothing happens and an error is logged.
