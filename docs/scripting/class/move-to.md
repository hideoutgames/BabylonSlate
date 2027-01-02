---
node: navigation.moveTo
---

# Move to

Sends an actor toward a destination along the navigation mesh.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Target | Actor Reference | Actor to move. It needs a Nav Agent component. Left unconnected the pin shows **Self** and uses the actor running the graph. |
| Destination | Vector3 | World position to walk to. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Out | Exec | Runs at once, while the actor starts walking. **Result** is still **None** here. |
| On Finished | Exec | Runs once, when this move ends, never in the same frame as **Out**. |
| Result | Move to Result | How the move ended. **None** until **On Finished** runs. |

## Result

| Result | When |
| --- | --- |
| **None** | The move has not finished yet. **Out** always sees this. |
| **Success** | The actor is within 75 units (0.75 m) of the destination, seen from above. Its height does not count ([Notes](#notes)). |
| **Failed** | The move could not happen (see below), or no route leads to the destination and the actor stopped as close as it could get. |
| **Aborted** | Another Move to (from a graph or a Behaviour Tree) or [Stop Movement](stop-movement.md) replaced or stopped the move, or the walking actor left the game. |

## Notes

- **Out** runs first, at once, and anything after it goes on without waiting for the walk. **On Finished** waits on its own: whatever **Out** waits for, such as a [Delay](delay.md), does not hold it back.
- A destination off the mesh snaps to the nearest point on it, when the mesh is within about 400 units (4 m) of it along each axis. The move goes to that point, and **Success** is measured from it.
- The distance is measured along the ground only, whatever the height between the actor and the destination. An actor that falls over the destination succeeds in the air, and one right under or over a destination on another floor succeeds where it is, even without a route there. The Behaviour Tree's [Move to](../behaviour-tree/move-to.md) task counts the height too. On a NavMesh baked on the 2D plane there is no height, so this is the whole distance.
- A new Move to ends the one under way, even when it cannot happen itself. The **On Finished** of the earlier move runs with **Aborted**.
- When the move cannot happen, the actor stays where it is, or stops when it was walking to an earlier destination, braking as after [Stop Movement](stop-movement.md). **On Finished** runs with **Failed** in the next frame, and Play warns once for each actor and reason. The warning names the actor and appears in the **Output Log** and the **Preview Session Report**, under the Scene, Scene Layer or Class that holds the actor. The reasons are:
  - The actor has no Nav Agent component.
  - The scene has no navigation mesh: none is baked, and none is **Dynamic**.
  - The destination is farther from the mesh than about 400 units (4 m).
  - The actor is not standing on the mesh, nor near it. One within about 400 units along the ground and 300 up or down is set onto the mesh. An actor with a Dynamic [Rigid Body](../../components/rigid-body.md) in a 3D Physics World is not set there and does not fail: it sets out once it has fallen near enough.
- A scene holds up to 128 Nav Agents. For one more, **On Finished** runs with **Failed** too, and Play warns once.
- When no route on the mesh leads to the destination, for example because it is on a separate island, the actor walks as close as it can get, Play warns the same way, and **On Finished** runs with **Failed** once the actor stops. When you repeat **Move to** toward a moving target, the warning can come up to 30 ticks (half a second) after the target loses its route.
- The same happens when a Dynamic [NavMesh Blocker](../../components/nav-mesh-blocker.md) or [Add Obstacle](add-obstacle.md) closes the way, or the destination itself, while the actor walks. If the way opens again within half a second after the actor stopped, it goes on instead. After **Failed**, it stays where it is until the next Move to, even when the way opens.
- On a [Dynamic NavMesh](../../ai/navigation.md#build-the-navmesh-while-the-game-runs) the actor waits for ground that is not built yet, for 30 seconds at most, before the move counts as failed.
- When a blocker covers the ground under the actor and there is no other ground near, the actor stands still and Play warns. The move goes on once the ground is free again.
- Wire **On Finished** back to an earlier node to walk again, for example to patrol between two points. Such a wire is followed once the nodes after **Out** have run, with what they wait for. Outputs of a [Sequence](sequence.md) there that wait beside each other do not hold it back.
- In a loop, the next pass starts once **On Finished** has run, and a [Break](break.md) after **On Finished** leaves the loop.
- If the walking actor is destroyed, or its scene or navigation mesh is replaced, **On Finished** runs with **Aborted** in the graph of any other object that sent it. The destroyed actor's own graphs end with it.
- A Pure Function cannot use Move to. In a Function, a connected **On Finished** makes the Function wait until it has run.
- If **Target** is connected to a reference that is empty or destroyed when the node runs, no actor moves and an error is logged. **Out** still runs, and **On Finished** runs with **Failed** in the next frame.
- When the node is [disabled](../index.md), or Development Only and left out of an exported game, no actor moves: **Out** runs and then **On Finished**, both at once, with **None** as the **Result**.
- In [Code](../code.md), `moveTo` starts the move only, as **Out** does.
