# Navigation

A navigation mesh (NavMesh) marks where AI characters can walk, so they can find paths around walls and each other.

## Bake a NavMesh

1. Choose **Place Actors > Gameplay > NavMesh** to add a NavMesh actor to the scene.
2. Select it and check its **Plane** in the **Inspector**: **Ground (X/Z)** for characters that walk over the ground of a 3D scene, **2D (X/Y)** for a 2D game seen from the front.
3. Tap **Bake NavMesh**. A dialog shows progress; you can cancel while it generates.
4. Turn on **Show Navmesh** in the viewport's **View** menu (<kbd>Shift</kbd>+<kbd>N</kbd>) to see the walkable area in green. If it cannot be drawn, the **Output Log** says why.
5. Save the scene. The NavMesh is stored with it.

Bake again after you change level geometry or a NavMesh setting. Turn on **Auto Bake on Save** to rebake every time you save the scene. A bake reads the geometry in the scene's **Viewport**, so a save while that is closed, or before you have shown it (as when a scene opens in **Script** mode), keeps the last NavMesh, and the **Output Log** says so. Play and Packaging never bake: they use the NavMesh saved with the scene.

## Ground or 2D

A NavMesh's own **Plane** setting decides which way it lies. A new NavMesh starts on the plane of the scene's **Physics World**, and from then on only you change it: switching the viewport between 2D and 3D, or changing the Physics World, does not. The baked NavMesh remembers its plane, and Play, Preview Build and the exported game follow it.

- **Ground (X/Z)** bakes the geometry of Mesh components that stay in place, plus NavMesh Blockers. Y is up. A Mesh on a dynamic or kinematic Rigid Body, a Movement actor or a Nav Agent, such as a character, carves nothing; set the [Mesh](../components/mesh.md)'s **Affects Navigation** to change that. A [Collider](../components/collider.md) adds its shape only when its **Affects Navigation** is **Always**.
- **2D (X/Y)** makes the whole X/Y plane a floor. Colliders with a 2D or Box shape that stay in place, Tilemap collision and NavMesh Blockers become walls. A Collider on a dynamic or kinematic Rigid Body, a Movement actor or a Nav Agent, such as a character, carves nothing; set a [Collider](../components/collider.md)'s **Affects Navigation** to change that.

Usually the plane matches the Physics World. When it does not, the bake and its paths still work, but physics may keep characters from following them, so the Inspector says so under **Plane**.

Blocking Volumes are physics only and do not affect the NavMesh.

## NavMesh settings

| Setting | Description |
| --- | --- |
| Type | **Static** (default) never changes in Play. **Dynamic Obstacles** is needed for blockers that move and for [Add Obstacle](../scripting/class/add-obstacle.md). |
| Plane | **Ground (X/Z)** or **2D (X/Y)**. See [Ground or 2D](#ground-or-2d). |
| Cell Size, Cell Height | Detail of the mesh, in world units. Default 20. Smaller values follow geometry more closely but bake more slowly. |
| Walkable Slope Angle | Steepest walkable slope, in degrees. Default 60. At 0, only flat ground is walkable. |
| Walkable Height, Walkable Climb, Walkable Radius | The headroom, step height and radius of the agents the mesh is built for, in world units. Defaults 200, 40 and 50, which suit the default Nav Agent. The bake rounds them to whole cells. |
| Generate | Static only. **Solo** (default) or **Tiled**. |
| Auto Bake on Save | Rebakes when you save the scene. Off by default. |
| Bake Bounds | Bakes only inside **Bake Bounds Min** and **Bake Bounds Max**, so a large scene bakes faster. |

On **2D (X/Y)** the floor is flat, so Cell Height, Walkable Slope Angle, Walkable Height and Walkable Climb do not apply and the Inspector hides them.

See [NavMesh](../components/nav-mesh.md) for every setting.

## Move characters

1. Select the character and choose **Add Component > AI > Nav Agent**.
2. Set its **Radius** (default 50), **Height** (default 200), **Max Speed** (default 350 units per second) and **Max Acceleration** (default 800).
3. Move it from a graph with [Move to](../scripting/class/move-to.md), or from a Behaviour Tree with the [Move to](../scripting/behaviour-tree/move-to.md) or [Move to Blackboard Key](../scripting/behaviour-tree/move-to-blackboard-key.md) task.

Agents steer around each other and face the direction they move. A scene holds up to 128 agents; one more does not move, and its first move warns.

| Node | Use |
| --- | --- |
| [Move to](../scripting/class/move-to.md) | Walks an agent to a point. The graph continues at once; **On Finished** runs when the move ends, with its **Result**: **Success** within 75 units of the point seen from above, **Failed** or **Aborted** (also when the agent is destroyed on its way). |
| [Stop Movement](../scripting/class/stop-movement.md) | Stops the agent and clears its destination. |
| [Find Path to](../scripting/class/find-path-to.md) | Returns the corner points of a route, or an empty array. |
| [Is Path Valid](../scripting/class/is-path-valid.md) | Checks whether a route exists. |
| [Is Navigation Being Built](../scripting/class/is-navigation-being-built.md) | Tells whether a mesh that is built while the game runs is still incomplete. |
| [Get Closest Navigable Point](../scripting/class/get-closest-navigable-point.md) | Snaps a position onto the NavMesh. |
| [Get Random Point in Radius](../scripting/class/get-random-point-in-radius.md) | Picks a walkable point, for wandering. |

## Block or slow areas

Choose **Place Actors > Gameplay > NavMesh Blocker** and scale the actor to size the volume.

| Setting | Description |
| --- | --- |
| Kind | **Box** or **Cylinder**. A cylinder's X and Z scale are its diameters. |
| Area | **Unwalkable** removes the area from the NavMesh. **Cost** keeps it walkable but more expensive, so agents prefer other routes. |
| Cost | How expensive a Cost area is, above 1. Default 10. |
| Dynamic | Applies the blocker during Play instead of baking it. A dynamic blocker follows the actor as it moves. A dynamic Unwalkable one needs a NavMesh of Type **Dynamic Obstacles**. |

Blockers that are not Dynamic are baked into the NavMesh, so bake again after moving them. From scripts, [Add Obstacle](../scripting/class/add-obstacle.md) and [Remove Obstacle](../scripting/class/remove-obstacle.md) carve temporary holes.

## Debug navigation

Type these in the Play [console](../debugging/console.md):

- `shownav` shows the NavMesh and blockers, Dynamic ones where they are now.
- `showpathfinding` shows each agent's current path and destination.
- `shownavagent` shows agent bounds, velocity, names and movement state.

## Gotchas

- A scene keeps one baked NavMesh. With several NavMesh actors, the last one you bake replaces the others, plane included. A streamed scene uses the NavMesh of the scene it loads into.
- When a scene's baked NavMesh cannot be read, because an older Haptic baked it or its file was cut short, the scene plays without navigation. Play and packaging each warn about it, naming the scene: bake the NavMesh again.
- Without a baked NavMesh, or without a Nav Agent, no actor moves: Move to runs **On Finished** with **Failed**, and the Move to task fails.
- Navigation queries reach about 400 units (4 m) from the NavMesh along each axis. A Move to destination within that reach snaps to the nearest point on the mesh; a point farther away counts as unreachable, so the actor does not move and Find Path to returns an empty path.
- An actor that is not standing on the NavMesh, nor within about 400 units of it along the ground and 300 up or down, does not move. One whose ground a dynamic blocker covers goes on once the ground is free again. A destination on a separate island of the mesh has no route: the actor walks as close as it can get.
- A dynamic Unwalkable blocker blocks nothing on a NavMesh baked as **Static**, on one that has no room left for all of it, or while a Nav Agent carries it.
- Each of these warns once for each actor and reason during a Play session, naming the actor, in the **Output Log** and the **Preview Session Report**. A NavMesh baked as **Static** warns once for the scene instead.
- On a dynamic Rigid Body in a 3D Physics World, on a Ground NavMesh, the Nav Agent steers horizontally and physics keeps gravity, so a falling agent still falls.
- Do not combine a Nav Agent with a Movement component on the same actor.

## Related

- [Nav Agent](../components/nav-agent.md)
- [NavMesh Blocker](../components/nav-mesh-blocker.md)
- [Behaviour Trees](behaviour-trees.md)
