---
component: NavMeshBlockerComponent
---

# NavMesh Blocker

A box or cylinder that blocks navigation or makes it more costly. It is not a physical collider.

## Add it

Choose **Place Actors > Gameplay > NavMesh Blocker**. It is not in the **Add Component** menu. The Inspector lists it as Nav Mesh Blocker Component.

## Settings

| Setting | Description |
| --- | --- |
| Dynamic | Applies the blocker at runtime, so it can move or be destroyed in Play. Default off. |
| Kind | **Box** or **Cylinder**. Default Box. |
| Area | **Unwalkable** removes the area from navigation. **Cost** keeps it walkable but makes crossing it more expensive. Default Unwalkable. |
| Cost | How much more expensive the area is to cross. Shown when Area is Cost. Above 1. Default 10. |

## Notes

- Works in scenes. A Scene Layer is never baked, so a static blocker does nothing there.
- The actor's scale sets the size of the volume. A cylinder's X and Z scale are its diameters.
- On a NavMesh whose **Plane** is **2D (X/Y)**, the blocker covers its X and Y size at any Z, and a cylinder's X and Y scale are its diameters.
- An Unwalkable blocker, box or cylinder, closes the ground inside its volume and is no ground itself: nobody walks on top of it or in it, however low or tall it is.
- On a **Ground (X/Z)** NavMesh, a blocker also closes the ground under it where there is less than the NavMesh's **Walkable Height** of room. A floor above it stays walkable when at least one **Cell Height** lies between them; a closer one may close too.
- Around a static blocker the bake keeps the NavMesh's **Walkable Radius** clear, as around a wall. A Dynamic one closes its own volume only, so agents pass closer to it: make it larger if they should keep away.
- On a NavMesh of Type **Dynamic** every blocker counts, with **Dynamic** on or off, and all of them keep the Walkable Radius clear. One that moves opens its old ground soon, and closes its new ground half a second after it has come to rest. For a blocker that must close ground while it moves, use Type **Dynamic Obstacles**.
- On the other types, a static blocker, Unwalkable or Cost, is baked into the [NavMesh](nav-mesh.md), so bake again after you place, move or resize it. A new **Cost** value alone needs no bake.
- On **Dynamic Obstacles**, a Dynamic Unwalkable blocker cuts the mesh in Play and takes its hole along as the actor moves. The mesh needs room for it (see [Add Obstacle](../scripting/class/add-obstacle.md)). Otherwise it blocks nothing until there is room, and the **Output Log** says why.
- A Dynamic Unwalkable blocker on an actor with a [Nav Agent](nav-agent.md), or attached below one, blocks nothing, since it would drive its own agent away. Nav Agents already avoid each other.
- A blocker on a hidden actor still blocks. Destroy the actor, or set its scale to 0, to open the ground.
- A blocker that moves rebuilds the mesh around it. That costs little for doors and vehicles, but a blocker tens of metres wide that moves every frame can take most of the frame.
- Agents choose cheaper routes around a Cost blocker when they can, along the edge of its volume.
- A Dynamic Cost blocker is not baked, so it makes every piece of the NavMesh it touches more expensive, not only the ground inside its volume. Open ground is often one large piece, and then agents walk straight through the blocker. A NavMesh baked with Type **Dynamic Obstacles** has smaller pieces, so agents go around it, though in a wider curve than its volume needs. Press <kbd>Shift</kbd>+<kbd>N</kbd> in the viewport to see the mesh.
- Scripts can read **Dynamic** and read or set **Kind**, **Area** and **Cost**. A change applies in Play to a Dynamic blocker; a static one keeps what was baked.
- The editor draws it as an amber dotted volume.

## Related

- [Navigation](../ai/navigation.md)
- [Blocking Volume](blocking-volume.md)
