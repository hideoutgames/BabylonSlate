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
| **Success** | The actor arrived within 75 units (0.75 m) of the destination, height included: right under a destination on the floor above, it has not arrived. |
| **Failed** | The move could not happen (see below), or no route leads to the destination and the actor stopped as close as it could get. |
| **Aborted** | Another Move to (from a graph or a Behaviour Tree) or [Stop Movement](stop-movement.md) replaced or stopped the move. |

## Notes

- **Out** runs first, at once, and anything after it goes on without waiting for the walk. **On Finished** waits on its own: whatever **Out** waits for, such as a [Delay](delay.md), does not hold it back.
- A destination off the mesh snaps to the nearest point on it, when the mesh is within 400 units (4 m) of it along each axis.
- When the move cannot happen, the actor stays where it is, **On Finished** runs with **Failed** in the next frame, and Play warns once for each actor and reason. The warning names the actor and appears in the **Output Log** and the **Preview Session Report**, under the Scene, Scene Layer or Class that holds the actor. The reasons are:
  - The actor has no Nav Agent component.
  - The scene has no baked navigation mesh.
  - The destination is farther from the mesh than 400 units (4 m).
  - The actor is not standing on the mesh.
- An actor with a Dynamic [Rigid Body](../../components/rigid-body.md) that falls or jumps onto the destination arrives when it lands: **On Finished** runs once it is within its Nav Agent's **Height** of the ground, or within 75 units when Height is smaller. An actor that stays higher up arrives over the destination:
  - At once when nothing pulls it down, such as a drone with a **Gravity Scale** of 0.
  - Once it has kept its height for a quarter of a second, for example on a ledge or held up by a script: it moves less than 5 units a second up or down, or even less where gravity is very weak. A flight that was level before it got there counts.
  - When it bobs up and down, once it has come no lower for as long as a jump 400 units (4 m) high takes: 1.8 seconds at normal gravity, longer when gravity is weaker, and never less than half a second.

  These are seconds of game time, so an actor that falls in slow motion, or while [**Set Time Dilation**](set-time-dilation.md) stops time, still arrives when it lands.
- An actor with a Dynamic Rigid Body can also set out while it is farther than 400 units (4 m) from the mesh along any axis, as long as it falls or jumps toward it: it walks once the mesh is in reach. If it does not come down, by the same rules as above, **On Finished** runs with **Failed** and Play warns that the actor is not standing on the mesh: at once for a drone without gravity, a quarter of a second after it came to rest on a high ledge, or when it has fallen past the mesh.
- A scene holds up to 128 Nav Agents. For one more, **On Finished** runs with **Failed** too, without a warning.
- When no route on the mesh leads to the destination, for example because it is on a separate island, the actor walks as close as it can get, Play warns the same way, and **On Finished** runs with **Failed** once the actor stops. When you repeat **Move to** toward a moving target, the warning can come up to 30 ticks (half a second) after the target loses its route.
- The same happens when a Dynamic [NavMesh Blocker](../../components/nav-mesh-blocker.md) or [Add Obstacle](add-obstacle.md) closes the way, or the destination itself, while the actor walks. If the way opens again within half a second after the actor stopped, it goes on instead. After **Failed**, it stays where it is until the next Move to, even when the way opens.
- When a blocker covers the ground under the actor and there is no other ground near, the actor stands still and Play warns. The move goes on once the ground is free again.
- Wire **On Finished** back to an earlier node to walk again, for example to patrol between two points. Such a wire is followed once whatever **Out** started has ended.
- In a loop, the next pass starts once **On Finished** has run, and a [Break](break.md) after **On Finished** leaves the loop.
- If the actor is destroyed while it walks, **On Finished** does not run. A loop in another actor's graph goes on with its next pass.
- A Pure Function cannot use Move to. In a Function, a connected **On Finished** makes the Function wait until it has run.
- If **Target** is connected to a reference that is empty or destroyed when the node runs, no actor moves and an error is logged. **Out** still runs, but **On Finished** does not.
- In [Code](../code.md), `moveTo` starts the move only, as **Out** does.
