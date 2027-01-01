---
component: RigidBodyComponent
---

# Rigid Body

Makes an actor move under physics: gravity, forces and collisions.

## Add it

Select an actor, then choose **Add Component > Physics > Rigid Body**. It needs a shape on the same actor to collide with anything: a [Collider](collider.md), or a [Mesh](mesh.md) with collision on.

## Settings

| Setting | Description |
| --- | --- |
| Motion Type | **Static**, **Kinematic** or **Dynamic**. Static never moves. Kinematic is moved by scripts, not by forces, and [pushes and carries](../physics/index.md#moving-a-kinematic-body) Dynamic bodies. Dynamic is moved by physics. Default Dynamic. |
| Mass | Mass of the body, at least 0.001. Default 1. |
| Gravity Scale | Multiplies the scene's gravity, 0 to 10. Default 1. |
| Linear Damping | Slows movement over time, 0 to 10. Default 0. |
| Angular Damping | Slows spinning over time, 0 to 10. Default 0. |
| Lock Position | Dynamic only. **X**, **Y** and **Z** toggles: the body never moves along a locked world axis, whatever pushes it. In 2D, X and Y. Default none. |
| Lock Rotation | Dynamic only. **X**, **Y** and **Z** toggles: the body never turns about a locked world axis. In 2D, one toggle for turning in the plane. Default none. |

A Static body shows only Motion Type, because the other settings do nothing.

## Notes

- Works in world scenes and in Scene Layers.
- One Rigid Body per actor: only the first is used, and Compiler Results warns about a second one.
- The scene's **Physics World** setting, **3D** or **2D**, decides which kind of physics the body uses. A Scene Layer simulates in its own 2D world when its **Enable Physics** is on.
- Compiler Results warns about a Rigid Body with no shape to collide with, and about a Collider that has no Rigid Body and is therefore not simulated. Mesh collision, Tilemaps and Blocking Volumes are solid without a Rigid Body, and a Collider beside them is simulated too.
- Use **Motion Type** Static with a Collider for a trigger volume or a fixed collider.
- [Add Impulse](../scripting/class/add-impulse.md), [Add Force](../scripting/class/add-force.md) and [Add Torque](../scripting/class/add-torque.md) push a Dynamic body from a script, and [Set Motion Type](../scripting/class/set-motion-type.md) changes **Motion Type** during Play.
- In a 3D scene a very slow Dynamic body comes to rest by itself: below about 10 to 15 units per second it loses roughly 30 units per second of speed every second, even in the air and with no damping. So gravity or a steady force that speeds a body up by less than that does not set it moving. Use a Kinematic body for something that must creep.
- A 3D body moves at most 20,000 units (200 m) per second and spins at most about 5,730 degrees per second. In 2D the spin tops out at 2,700 degrees per second at the default Physics Rate.
- A locked axis holds the body where it is when the lock takes effect, against gravity, forces, impulses and collisions: along a locked axis, other bodies stop against it as against a wall. Moving the actor from a script, or teleporting it, still moves it, and the lock then holds the new place. Lock a 3D body's Position Z for a 2.5D game, or its Rotation X and Z so it never tips over. A body that locks one rotation axis can come to rest on an edge, where lying flat would take a turn about that axis. [Set Lock Position](../scripting/class/set-lock-position.md) and [Set Lock Rotation](../scripting/class/set-lock-rotation.md) change them during Play.
- A Dynamic Rigid Body beside [Movement](movement.md) is steered by Movement and kept upright. A Kinematic one is moved by Movement's own character controller, and a Static one stops Movement.

## Related

- [Physics](../physics/index.md)
- [Collision](../physics/collision.md)
- [Physics Constraint](physics-constraint.md)
