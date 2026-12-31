---
node: bt.task.moveTo
---

# Move to

Moves the actor to a world position along the navigation mesh.

## Settings

| Setting | Default | Description |
| --- | --- | --- |
| Destination | 0, 0, 0 | The world position to move to. |
| Accept Radius | 50 | How close to the destination, in world units (centimetres), the actor must get to count as arrived. The default is 50; a smaller value than 2 counts as 2, as close as an actor comes to rest. |

## Notes

- The task stays running until the actor is within **Accept Radius** of the destination, then succeeds.
- The actor brakes from that moment, so it comes to rest nearer the destination than Accept Radius: up to its braking distance further on, which is **Max Speed** × Max Speed ÷ (2 × **Max Acceleration**) of its [Nav Agent](../../components/nav-agent.md), about 70 units at the defaults. At the defaults it rests about 70 units before the destination with an Accept Radius of 150, and about 20 before it with 50, since an actor also slows down over its last stretch. An actor that is fast for its acceleration runs past a destination with a small Accept Radius: at 600 and 800 it passes it by about 130 units. Raise Max Acceleration or Accept Radius then.
- An actor with a Dynamic [Rigid Body](../../components/rigid-body.md) that falls or jumps onto the destination arrives when it lands: the task stays running until it is within its Nav Agent's **Height** of the ground, or within Accept Radius when that is larger. An actor that stays higher up arrives over the destination:
  - At once when nothing pulls it down, such as a drone with a **Gravity Scale** of 0.
  - Once it has kept its height for a quarter of a second, for example on a ledge or held up by a script: it moves less than 5 units a second up or down, or even less where gravity is very weak. A flight that was level before it got there counts.
  - When it bobs up and down, once it has come no lower for as long as a jump 400 units (4 m) high takes: 1.8 seconds at normal gravity, longer when gravity is weaker, and never less than half a second.

  These are seconds of game time, so an actor that falls in slow motion, or while [**Set Time Dilation**](../class/set-time-dilation.md) stops time, still arrives when it lands.
- An actor with a Dynamic Rigid Body can also set out while it is farther than 400 units (4 m) from the NavMesh along any axis, as long as it falls or jumps toward it: it walks once the NavMesh is in reach. If it does not come down, by the same rules as above, the task fails and Play warns that the actor is not standing on the NavMesh: at once for a drone without gravity, a quarter of a second after it came to rest on a high ledge, or when it has fallen past the NavMesh.
- It needs a baked NavMesh in the scene and a **Nav Agent** component on the actor, otherwise it fails. It also fails when the destination is farther than 400 units (4 m) from the NavMesh, or the actor is not standing on it; a destination closer than that snaps onto the mesh.
- Each failure warns once for each actor and reason, naming the actor, in the **Output Log** and the **Preview Session Report**.
- When no route on the NavMesh leads to the destination, the actor walks as close as it can get and the task keeps running; Play warns once, as for a failure.
- The task fails when another move replaces its own, such as a graph's [Move to](../class/move-to.md) or a second Move to task for the same actor, or when [Stop Movement](../class/stop-movement.md) stops it. The other move goes on.
- If the tree aborts the task, the actor stops, unless another move has replaced the task's.
