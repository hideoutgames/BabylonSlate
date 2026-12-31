---
node: actor.setHiddenInGame
---

# Set Actor Hidden in Game

Hides or shows the actor and all its components. Actors attached to it keep their own visibility; collision is unchanged.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Target | Actor Reference |  |
| New Hidden | Bool | True hides the actor, false shows it again. Defaults to on. |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- Leave **Target** unconnected to use the actor running the graph; the pin shows **Self**.
- Hiding an actor hides every component it draws. Actors attached to it keep their own visibility.
- Its lights go out, and its [Layer Components](../../components/layer-component.md) stop showing and taking input.
- Its [Particle](../../components/particle.md) components draw nothing and emit nothing new until it shows again. Their effects run on meanwhile, so one that ends still runs [Event On Particles Finished](event-on-particles-finished.md). Particles that run on the GPU hold still while hidden and go on from there, except after a time longer than they live, when they are gone.
- A hidden actor still collides, ticks and plays its sounds.
- [Set Visibility](set-visibility.md) hides one component instead.
- On a Scene Layer actor it sets its [Visibility](../../scenes/scene-layers.md#visibility): hidden is Collapsed, which also hides the actors it holds and gives up its place in the layout; shown is Visible. [Set Element Visibility](set-element-visibility.md) sets any of the five states.
- If **Target** is empty when the node runs, nothing happens and an error is logged.
