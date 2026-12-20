---
component: NavMeshComponent
---

# NavMesh

Settings for baking the walkable surface that Nav Agents use to find paths.

## Add it

Choose **Place Actors > Navigation > NavMesh**. It is not in the **Add Component** menu. The Inspector lists it as Nav Mesh Component.

## Bake it

1. Select the NavMesh actor and choose **Bake NavMesh** on its component card.
2. Wait for the bake to finish. A dialog shows progress, and **Cancel** works while the mesh is being generated.
3. Turn on **Show Navmesh** in the viewport's **View** menu to see the baked mesh in green.

The baked mesh is stored with the Scene. Bake again after you change level geometry. Play never bakes.

## Settings

| Setting | Description |
| --- | --- |
| Cell Size | Grid cell width, in world units. Smaller is more precise and slower. Default 20. |
| Cell Height | Grid cell height, in world units. Default 20. |
| Walkable Slope Angle | Steepest walkable slope, 0 to 90 degrees. Default 60. |
| Walkable Height | Least headroom an agent needs, in world units. Default 200. |
| Walkable Climb | Tallest step an agent can climb, in world units. Default 40. |
| Walkable Radius | Distance kept from walls, in world units. Default 50, which closes gaps narrower than about 120. |
| Generate | **Solo** or **Tiled**. Tiled bakes in tiles, which suits large levels. Default Solo. |
| Support Dynamic Obstacles | Bakes a mesh that obstacles can cut at runtime. Always tiled. Default off. |
| Auto Bake on Save | Bakes whenever the Scene is saved. Default off. |
| Bake Bounds | Limits the bake to a box. Default off. |
| Bake Bounds Min, Bake Bounds Max | Corners of that box, in world units. Defaults -5000, -1000, -5000 and 5000, 1000, 5000. |

Advanced shape settings, which you can usually leave alone: **Max Edge Length** (12), **Max Simplification Error** (1.3), **Min Region Area** (8), **Merge Region Area** (20), **Max Verts per Polygon** (6), **Detail Sample Distance** (6) and **Detail Sample Max Error** (1).

## Notes

- Works in world scenes and in Scene Layers.
- Match **Walkable Height** and **Walkable Radius** to your [Nav Agents](nav-agent.md)' **Height** and **Radius**.
- The bake measures in cells, so it rounds the Walkable settings to whole cells: Walkable Height and Walkable Radius round up, Walkable Climb rounds down. With the default 20 cells a Walkable Radius of 50 keeps 60 from walls, so a doorway or corridor narrower than about 120 between walls has no walkable path through it: lower Walkable Radius (and your Nav Agents' Radius) for narrower ones. Walkable Height is at least three Cell Heights. A row shows what it bakes as when the cells change it more than that, such as a Walkable Climb under one Cell Height, which bakes as 0.
- The advanced shape settings are counted in cells, so they scale with Cell Size and Cell Height.
- In 3D the bake uses the geometry of Mesh components that affect navigation (by default those on actors that stay in place: not on a dynamic or kinematic Rigid Body, a Movement actor or a Nav Agent; see the [Mesh](mesh.md)'s **Affects Navigation**), the shapes of Colliders whose **Affects Navigation** is **Always**, and static unwalkable [NavMesh Blockers](nav-mesh-blocker.md). In 2D it uses 2D Colliders that affect navigation (by default those that stay in place: not triggers, Light Only Colliders, or Colliders on a dynamic or kinematic Rigid Body, a Movement actor or a Nav Agent; see the [Collider](collider.md)'s **Affects Navigation**), Tilemaps with collision (where each Tilemap actor places its map), and those blockers.
- **Frame Selection** (<kbd>F</kbd>) on a NavMesh shows what it covers: its Bake Bounds when they are on, else the navmesh it baked while **Show Navmesh** draws it, else the geometry it bakes from.
- Dynamic and Cost blockers are not baked. They apply in Play.
- Runtime obstacles from [Add Obstacle](../scripting/class/add-obstacle.md) need Support Dynamic Obstacles.
- Scripts can read **Cell Size**, **Cell Height**, the four **Walkable** settings and **Support Dynamic Obstacles**. They cannot change them: the mesh is baked in the editor.

## Related

- [Navigation](../ai/navigation.md)
- [Nav Agent](nav-agent.md)
