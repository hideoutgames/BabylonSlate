---
component: NavMeshComponent
---

# NavMesh

Settings for the walkable surface that Nav Agents use to find paths: baked in the editor, or built while the game runs.

## Add it

Choose **Place Actors > Gameplay > NavMesh**. It is not in the **Add Component** menu. The Inspector lists it as Nav Mesh Component.

## Choose a type

| Type | When |
| --- | --- |
| **Static** | The level never changes in Play. It costs the game nothing but memory, and every path is known from the first frame. |
| **Dynamic Obstacles** | A level that stays as it is, with doors, vehicles or other blockers that close parts of it. |
| **Dynamic** | The level itself changes, is spawned by scripts, or arrives with [Scene Streaming](../scenes/streaming.md). Nothing is baked. See [Navigation](../ai/navigation.md#build-the-navmesh-while-the-game-runs). |

## Bake it

A **Dynamic** NavMesh needs no bake, and its card has no **Bake NavMesh**.

1. Select the NavMesh actor and choose **Bake NavMesh** on its component card.
2. Wait for the bake to finish. A dialog shows progress, and **Cancel** works while the mesh is being generated.
3. Turn on **Show Navmesh** in the viewport's **View** menu to see the baked mesh in green.

The baked mesh is stored with the Scene. Bake again after you change level geometry or a setting below. Play never bakes.

## Settings

| Setting | Description |
| --- | --- |
| Type | **Static** never changes in Play. **Dynamic Obstacles** bakes a mesh that [NavMesh Blockers](nav-mesh-blocker.md) and [Add Obstacle](../scripting/class/add-obstacle.md) can cut holes in during Play; it is always baked in tiles. **Dynamic** is built while the game runs and follows changes to the level. Bake again after you choose Static or Dynamic Obstacles. Default Static. |
| Plane | The plane characters walk on: **Ground (X/Z)**, with Y up, or **2D (X/Y)**. A new NavMesh takes the plane of the Scene's **Physics World**; after that only you change it. The Scene's **Viewport** and Physics World do not. |
| Cell Size | Grid cell width, in world units. Smaller is more precise and slower. 5 or more. Default 20. |
| Cell Height | Ground only. Grid cell height, in world units, 5 or more. Default 20. The baked ground is rounded up to whole cells, so agents stand up to this much above the real ground: a smaller value brings them closer and bakes more slowly. |
| Walkable Slope Angle | Ground only. Steepest walkable slope, 0 to 90 degrees. Default 60. At 0, only flat ground is walkable. |
| Walkable Height | Ground only. Least headroom an agent needs, in world units. Default 200. |
| Walkable Climb | Ground only. Tallest step an agent can climb, in world units. Default 40. |
| Walkable Radius | Distance kept from walls, in world units. Default 50, which closes gaps narrower than about 120. |
| Generate | Static only. **Solo** or **Tiled**. Tiled bakes in tiles, which suits large levels. Default Solo. |
| Auto Bake on Save | Not for Dynamic. Bakes whenever the Scene is saved. Default off. |
| Bake Bounds | Limits the mesh to a box. Default off. Called **Bounds** for Dynamic, which builds every tile the box touches, so ground can reach up to 32 cells (6.4 m at the default Cell Size) beyond it. |
| Bake Bounds Min, Bake Bounds Max | **Bounds Min** and **Bounds Max** for Dynamic. Corners of that box, in world units; X and Y only on the 2D plane. Defaults -5000, -1000, -5000 and 5000, 1000, 5000. |

Advanced shape settings, which you can usually leave alone: **Max Edge Length** (12), **Max Simplification Error** (1.3), **Min Region Area** (8), **Merge Region Area** (20), **Max Verts per Polygon** (6), and on Ground **Detail Sample Distance** (6) and **Detail Sample Max Error** (1). A Detail Sample Distance of 0 turns detail sampling off, so the mesh follows bumps less closely; anything between 0 and 1 bakes as 1.

## Notes

- On the 2D plane the floor is flat and walls have no top, so the Ground only settings and the detail settings are hidden and the bake uses their defaults. The values you stored come back when you choose Ground again.
- When **Plane** does not match the Scene's Physics World, the NavMesh still bakes and finds paths, but characters may not be able to follow them. The Inspector says so under **Plane**.
- A Scene keeps one baked mesh: baking a second NavMesh actor replaces it, plane included. A Dynamic NavMesh wins over a stored bake. Streamed Scenes use the mesh of the Scene they load into, not their own: a Dynamic one grows over their floors, while on a baked one agents do not walk there, and the Inspector says so under **Type**.
- With a Dynamic NavMesh, **Show Navmesh** shows the mesh that the game builds of the Scene as it stands now, without its streamed Scenes. In Play, `shownav` shows the ground built so far.
- Bakes in scenes only. A Scene Layer has no NavMesh of its own, so place it in the scene.
- Match **Walkable Height** and **Walkable Radius** to your [Nav Agents](nav-agent.md)' **Height** and **Radius**.
- The bake measures in cells, so it rounds the Walkable settings to whole cells: Walkable Height and Walkable Radius round up, Walkable Climb rounds down. With the default 20 cells a Walkable Radius of 50 keeps 60 from walls, so a doorway or corridor narrower than about 120 between walls has no walkable path through it: lower Walkable Radius (and your Nav Agents' Radius) for narrower ones. Walkable Height is at least three Cell Heights. A row shows what it bakes as when the cells change it more than that, such as a Walkable Climb under one Cell Height, which bakes as 0.
- The advanced shape settings are counted in cells, so they scale with Cell Size and Cell Height.
- On **Ground (X/Z)** the bake uses the geometry of Mesh components that affect navigation (by default those on actors that stay in place: not on a dynamic or kinematic Rigid Body, a Movement actor or a Nav Agent; see the [Mesh](mesh.md)'s **Affects Navigation**), the shapes of Colliders whose **Affects Navigation** is **Always**, and static [NavMesh Blockers](nav-mesh-blocker.md). On **2D (X/Y)** it uses Colliders with a 2D or Box shape that affect navigation (by default those that stay in place: not triggers, Light Only Colliders, or Colliders on a dynamic or kinematic Rigid Body, a Movement actor or a Nav Agent; see the [Collider](collider.md)'s **Affects Navigation**), Tilemaps with collision (where each Tilemap actor places its map), and those blockers.
- **Frame Selection** (<kbd>F</kbd>) on a NavMesh shows what it covers: its Bake Bounds when they are on, else the navmesh it baked while **Show Navmesh** draws it, else the geometry it bakes from.
- Dynamic blockers are not baked. They apply in Play. Unwalkable ones, and obstacles from [Add Obstacle](../scripting/class/add-obstacle.md), need a NavMesh of Type **Dynamic Obstacles** or **Dynamic**.
- Scripts can read **Type** (as `static`, `dynamicObstacles` or `dynamic`), **Cell Size**, **Cell Height** and the four **Walkable** settings, as they are stored. They cannot change them.

## Related

- [Navigation](../ai/navigation.md)
- [Nav Agent](nav-agent.md)
