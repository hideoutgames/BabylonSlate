---
node: transform.setComponentWorldTransform
---

# Set Component World Transform

Sets the component's transform in the world; it stays attached and keeps that place until its parent moves.

## Inputs

| Pin | Type |
| --- | --- |
| In | Exec |
| Target | ActorComponent Reference |
| New Transform | Transform |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- The new transform is in the world, including its actor's and parent components' transforms.
- The component stays attached: when its parent moves later, it moves with it.
- A new place for a collider's component moves its collision too.
- A value that is not a finite number changes nothing.
- For a component of a Scene Layer actor, this is measured from the actor's place on the layer's canvas, as [Get Actor World Location](get-actor-world-location.md) returns it, not from where its anchors draw it.
- If **Target** is empty when the node runs, nothing happens and an error is logged.
