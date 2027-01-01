---
component: BlockingVolumeComponent
---

# Blocking Volume

An invisible solid box that stops physics bodies, shaped by the actor's transform.

## Add it

Choose **Place Actors > Gameplay > Blocking Volume**. It is not in the **Add Component** menu.

## Settings

A Blocking Volume has no settings of its own. Move, rotate and scale the actor to shape the box: it is 100 units (1 m) on each side at a scale of 1, and never thinner than 10 units.

## Notes

- Works in world scenes and in Scene Layers.
- In the editor it appears as a blue dotted box. It is hidden in Play and exports.
- It is solid without a Rigid Body or Collider, and nothing that hits it moves it. A script can move the actor: the box is then at its new place at once. It passes what lay between, and a body that it ends up in is squeezed out. On an actor with a [Rigid Body](rigid-body.md), or under a parent with a Dynamic or Kinematic one, the box is a part of that body: it moves with it and pushes what it meets.
- It is on the first [collision layer](../physics/collision.md#collision-layers), **Default** unless renamed, and blocks every layer. A [Collider](collider.md) on the same actor adds its shape to the volume's static body, for example an **Is Trigger** Collider that raises overlaps while the volume still blocks.
- Navigation ignores it. To block paths, use a [NavMesh Blocker](nav-mesh-blocker.md).
- The Inspector lists it as Blocking Volume Component.

## Related

- [Collision](../physics/collision.md)
- [Collider](collider.md)
