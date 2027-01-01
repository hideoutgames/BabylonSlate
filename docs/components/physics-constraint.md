---
component: PhysicsConstraintComponent
---

# Physics Constraint

Connects this actor's body to another actor's body with a fixed, ball socket, hinge or distance joint.

## Add it

Select an actor, then choose **Add Component > Physics > Physics Constraint**. Both actors need collision, and at least one must be Dynamic.

## Settings

| Setting | Description |
| --- | --- |
| Enabled | Connects the bodies during Play. Default on. |
| Target Actor | The other actor. The list has every actor of the scene with a physics body: a Rigid Body, [Movement](movement.md), a [Blocking Volume](blocking-volume.md), or a Mesh, Dynamic Runtime Mesh, Landscape or Tilemap with collision. Empty leaves the constraint unconnected. |
| Constraint Type | **Fixed**, **Ball Socket** (**Pivot** in 2D), **Hinge** or **Distance** (3D only). Default Ball Socket. |
| Collide Connected | Lets the two bodies collide with each other. Default off. |
| Local Anchor | Connection point in this actor's local space. |
| Target Local Anchor | Connection point in the target actor's local space. |

Each type adds its own settings:

| Type | Settings |
| --- | --- |
| Fixed | **Local Frame Rotation** and **Target Frame Rotation** set the locked relative orientation, in degrees. |
| Hinge | **Local Hinge Axis**, **Target Hinge Axis**, **Local Reference Axis** and **Target Reference Axis** (3D), and **Angle Limits** with **Minimum Angle** and **Maximum Angle** (default -45 and 45). |
| Distance | **Distance** keeps the anchors exactly this far apart, in world units. Default 100. It is not a maximum rope length. 0 pins the two anchors together. |

## Notes

- Works in world scenes and in Scene Layers.
- Ball Socket keeps the anchors together and leaves rotation free. A hinge rotates around one axis. In 2D it rotates around Z.
- A character with [Movement](movement.md) can carry a Dynamic body, such as a lantern or a flail. With **Collide Connected** off it walks through what it carries, also through what hangs on that by further constraints, such as the ball at the end of a chain. So it neither pushes nor stands on a body that is joined to it in this way. In 3D, turn it on only for a body that hangs clear of the character's capsule: one that the joint pulls against the capsule pushes the character along.
- A hinge's reference axis sets zero angle and must not be parallel to its hinge axis.
- A hinge's angles count how far this actor turns about the axis, seen from the target, in the direction of a positive rotation about it. With 0 and 90, a door that carries the constraint and hangs on a post opens from 0 to 90 degrees. On the post with the door as its target, they count the post's turn, so the door opens the other way.
- In a Class or Prefab, set the target after you place it in a scene, or use the component's **Set Connected Actor** function.
- Duplicating a connected selection reconnects the copies to each other.
- In Play, a constraint that joins nothing is reported once in the **Output Log** and the **Preview Session Report**: one whose **Target Actor** is its own actor, is not in the scene, is in another physics world (the scene and each Scene Layer have their own) or has no physics body, whose own actor has no physics body, or whose values make no joint, such as a **Minimum Angle** above the **Maximum Angle**. The rest of the game keeps running, and a joint it had before such values stays. A script can set values one after another in any order: they count together, at the next physics step. A target destroyed during Play just releases the joint.

## Related

- [Constraints and ragdolls](../physics/constraints.md)
- [Rigid Body](rigid-body.md)
