---
component: RagdollComponent
---

# Ragdoll

Turns a Model's skeleton into physics bodies that collapse from its current animation pose.

## Add it

Select an actor with a [Mesh](mesh.md) that uses a Model with a skeleton, then choose **Add Component > Physics > Ragdoll**. It does not appear in 2D scenes or in Scene Layers.

## Settings

| Setting | Description |
| --- | --- |
| Enabled | Starts the ragdoll. Enabling captures the current animation pose. Disabling releases it and animation resumes. Default off. 3D physics only. |
| Total Mass | Mass shared across the bones, in kilograms, 0.001 or more. Default 60. |
| Bone Radius | Collision radius of each bone, in centimetres, 0.1 or more. Default 8. |
| Angular Limit | Furthest a joint can rotate from the captured pose, 0 to 180 degrees. Default 45. |
| Linear Damping | Slows movement over time. Default 0.05. |
| Angular Damping | Slows spinning over time. Default 0.3. |
| Friction | Grip on contact. Default 0.5. |
| Restitution | Bounciness, 0 to 1. Default 0. |
| Layer | The collision layer the bones are on. |
| Collision Preset | A project Collision Preset (default **Default**) or **Custom**; Layer and Collision Responses are read only unless Custom. |
| Collision Responses | Ignore, Overlap or Block for every layer. |
| Bone Names | Optional. Empty uses the whole skeleton. |

## Bone Names

For a partial ragdoll, add the exact names of bones that form one connected chain or subtree, including the parents that connect them. When the actor's Model is on a Skeleton, **Add Bone** picks them from its bones. The other bones keep their captured pose. A ragdoll uses up to 128 bones.

## Notes

- World scenes only.
- One enabled Ragdoll per actor. Actor scale must be positive.
- An enabled ragdoll starts once its Model has loaded; until then the actor keeps its ordinary collision.
- **Status** reads `disabled`, `pending` until the pose is captured, `active` while the bones simulate, or `failed`. Read it with **Get Variable**.
- While active, the bones replace the actor's ordinary collision, and [Set Actor Enable Collision](../scripting/class/set-actor-enable-collision.md) turns theirs off and on: without it the limp body falls through the floor. The actor follows the root bone, so its camera and attached actors stay with the body.
- Turning the actor while it is limp leaves the body as it lies. Moving it, as with Set Actor Location, ends the ragdoll there; while Enabled is on it starts again from the pose at the new place.
- Root motion does not move the actor while the ragdoll is active.
- There is no get-up animation and no blend between animation and physics: the character shows its Animation Graph's current pose in the next frame.
- With [Movement](movement.md#with-a-ragdoll) on the same actor, Movement rests while the ragdoll is active, and the character stands up where the body lies when it ends.
- [Add Impulse](../scripting/class/add-impulse.md) and [Add Force](../scripting/class/add-force.md) push the whole ragdoll. The nodes that set or read a velocity and Add Torque do not reach its bones. Set **Enabled** from a graph to trigger it.
- A smaller Bone Names set suits detailed characters.

## Related

- [Constraints and ragdolls](../physics/constraints.md)
- [Models](../graphics/models.md)
