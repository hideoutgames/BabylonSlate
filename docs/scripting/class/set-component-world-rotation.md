---
node: transform.setComponentWorldRotation
---

# Set Component World Rotation

Sets the component's rotation in the world; it stays attached and keeps that place until its parent moves.

## Inputs

| Pin | Type |
| --- | --- |
| In | Exec |
| Target | ActorComponent Reference |
| New Rotation | Rotator |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- The new rotation is in the world, including its actor's and parent components' transforms.
- The component stays attached: when its parent moves later, it moves with it.
- Rotations are in degrees.
- A new place for a collider's component moves its collision too.
- A value that is not a finite number changes nothing.
- For a component of a Scene Layer actor, the actor counts as its layer's canvas places it, not as its anchors draw it.
- If **Target** is empty when the node runs, nothing happens and an error is logged.
