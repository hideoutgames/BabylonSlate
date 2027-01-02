# Movement

The Movement component walks, runs and jumps an actor across collision surfaces, driven by your input graphs. Without gravity it moves the actor freely in every direction instead, for top-down 2D games and flying actors.

## Add Movement

1. Select an actor in a 3D or 2D scene and choose **Add Component > General > Movement**.
2. Place the actor above a floor that has collision, without overlapping other colliders.
3. Connect input in the actor's Class graph (see below), then press **Play**.

Movement gives the actor its own upright capsule, centred on the actor, or uses the capsule [Collider](../components/collider.md) you choose in its **Collider** setting, which suits an actor whose origin is at its feet ([use a Collider as the capsule](../components/movement.md#use-a-collider-as-the-capsule)). World +Y is up in both 3D and 2D. In 3D the actor moves on X and Z; in 2D it moves on X. Y is used for jumping and falling. Without gravity, input moves the actor on Y as well; see [Movement without gravity](#movement-without-gravity).

Add a dynamic [Rigid Body](../components/rigid-body.md) to the same actor to let physics move it instead. See [Movement with a Rigid Body](#movement-with-a-rigid-body).

Movement does not work in Scene Layers.

## Connect input

1. Add an [Event Input Axis](../scripting/class/event-input-axis.md) for a 2D axis, such as Move.
2. From **Held**, call **Convert Input** on the Movement component with the axis **Value**, then pass its **Direction** to **Set Movement Input**.
3. From **Released**, call **Set Movement Input** with a zero direction, so the actor stops accelerating.
4. Add an [Event Input Action](../scripting/class/event-input-action.md) for Jump and call **Jump** from **Started**.

A 1D axis works too: use its value as X and leave Y at zero.

## Functions

| Function | Description |
| --- | --- |
| Convert Input | Turns a Vector2 into a world direction, applying **Dead Zone**, **Input Scale**, **Input Space** and a yaw in degrees. 2D uses X only, or X and Y without gravity. |
| Set Movement Input | Keeps moving in a world direction until you set another one. |
| Add Movement Input | Adds a direction for this frame only: every physics step until the next frame moves by it. Call it every frame while held, from an actor without a [Tick Interval](../scripting/class/event-tick.md#tick-interval). A character covers the same distance at any frame rate. |
| Set Velocity | Replaces the world velocity, in units per second. |
| Add Velocity | Adds a velocity change, for knockback or launch pads. |
| Jump | Requests a jump, using **Coyote Time** and **Jump Buffer Time**. |
| Stop Immediately | Clears velocity, input and any buffered jump. |

Combined input is limited to full strength, so diagonal movement is not faster.

Read the current state from **Velocity**, **Speed** (horizontal, or in every direction without gravity), **Is Grounded**, **Is in Air** and **Is Moving**. React to changes with [Event On Movement Started](../scripting/class/event-on-movement-started.md), [Stopped](../scripting/class/event-on-movement-stopped.md), [Jumped](../scripting/class/event-on-movement-jumped.md), [Left Ground](../scripting/class/event-on-movement-left-ground.md) and [Landed](../scripting/class/event-on-movement-landed.md).

## Settings

| Setting | Default | Description |
| --- | --- | --- |
| Enabled | On | Off stops movement but keeps the capsule. |
| Max Speed | 500 | Top speed from input, in units per second (cm/s in 3D). |
| Acceleration | 3000 | How quickly movement reaches its target speed, in units per second squared. |
| Braking | 4000 | How quickly the actor slows when input stops, in units per second squared. |
| Jump Speed | 600 | Upward speed when a jump starts, in units per second. Slopes and lifts add to it ([jumps from slopes and lifts](#jumps-from-slopes-and-lifts)). Unused without gravity. |
| Gravity Scale | 1 | Multiplier for the scene's gravity. 0 moves the actor freely in every direction. Ignored beside a dynamic Rigid Body, which uses its own Gravity Scale. |
| Air Control | 0.35 | Steering while airborne, from 0 (keep momentum) to 1 (full control). Without gravity, steering is always full. |
| Max Fall Speed | 4000 | Fastest downward speed, in units per second. Unused without gravity. |
| Input Space | World | 3D only. **World** or **Actor**: whether Convert Input uses fixed directions or the actor's heading. |
| Input Yaw | 0 | 3D only. Turns input directions around world Y, in degrees. Set it from a graph for camera-relative controls. |
| Input Scale | 1 | Scales input strength in Convert Input. |
| Dead Zone | 0.1 | Small input values that Convert Input ignores. |
| Radius | 40 | Capsule radius in world units. |
| Height | 180 | Total capsule height in world units. |
| Max Slope Angle | 50° | Steepest surface that counts as ground. The actor keeps its horizontal speed up to it ([slopes](#slopes)). |
| Ground Snap Distance | 10 | Keeps the actor on the ground over small drops. Beside a dynamic Rigid Body, how far below the actor still counts as ground. |
| Coyote Time | 0.1 s | A jump still works this long after walking off an edge, but not after a [Teleport](../scripting/class/teleport.md). |
| Jump Buffer Time | 0.1 s | A jump pressed this long before landing still happens. |
| Keep Base Velocity | On | The actor keeps the speed of the ground it jumps or walks off, up and down too ([moving ground](#moving-ground)). |
| Turn With Base | On | 3D only. Ground that turns under the actor turns the actor too ([moving ground](#moving-ground)). |

## Slopes

The actor keeps its horizontal speed on every slope up to **Max Slope Angle**. At a **Max Speed** of 500 it covers 500 units across the ground every second, uphill, downhill and on the flat, in 3D and 2D, with or without a Rigid Body.

Without a Rigid Body, or with a Kinematic one:

- A slope steeper than Max Slope Angle stops the actor like a wall. In 3D and 2D, an actor that lands on one slides down it and cannot jump. Where steep surfaces hold it between them, as in a notch or a narrow shaft, it stands and can jump out.
- The actor walks up steps of up to about 15 cm at the default settings. The limit grows with **Radius** and **Max Slope Angle**: it is roughly Radius × (1 − cos Max Slope Angle). A higher step stops it like a wall.
- The actor fits through a passage exactly as high or as wide as its capsule.
- The actor stays on the ground at the foot and the top of a slope and over small steps, so Left Ground and Landed do not run there. At the default settings a drop of up to about 25 cm keeps it on the ground: that is **Ground Snap Distance** and the height of a step it walks up, together. A drop of 30 cm makes it fall.
- When input stops, the actor stands still on the slope.
- **Velocity** has no Y part while the actor is on the ground, even on a slope.

A Dynamic Rigid Body keeps the vertical speed that physics gives it, and can slide down slowly when it stands on a slope. A small step bumps it up, so Left Ground and Landed can run there.

### Jumps from slopes and lifts

Without a Rigid Body, or with a Kinematic one, a jump starts with more than **Jump Speed** on ground that takes the actor up:

- **Rising ground**, such as a lift, adds its own speed. The jump rises as high above the lift as it does above level ground. Ground faster than Jump Speed adds no more than Jump Speed, so a fast piston cannot hurl the actor away.
- **A launch** by a script, such as **Add Velocity** or Add Impulse on a launch pad, is never slowed by a jump: when the launch is faster than the jump, the actor goes on at its speed.
- **Running up a slope** helps a little: the jump starts at √(Jump Speed² + climbing speed²). At the default settings a jump off the top of a ramp rises about 195 units at 20° and 304 at 45°, and 179 on level ground. A jump in the middle of a 45° slope still clears the slope by about 38 units.
- **A sinking lift** lowers the jump, as the actor keeps the lift's speed: from a lift that sinks at 300 units a second a jump of 600 starts at 300. From one that sinks faster than Jump Speed the actor falls, more slowly than the lift, and leaves it that way. Turn **Keep Base Velocity** off for a jump as from level ground. A slope that goes down takes nothing away.

**Add Velocity** and **Add Impulse** upwards add to the lift's speed and to the whole climbing speed, because they add to the velocity the actor has.

With a Dynamic Rigid Body, a jump adds **Jump Speed** to the body's own upward speed, and a sinking lift lowers it in the same way.

## Moving ground

The actor goes along with whatever it stands on, its base: a platform that moves sideways, a lift, a turntable, a ship or a crate. In every physics step the base's own movement at the actor's feet is added to what input does, in 3D and 2D, with or without a Rigid Body on the actor.

- It does not matter what moves the base: a script, a [Tween](../scripting/class/tween-actor-location.md), a Timeline, an animation, or physics. Give a platform that you move a Kinematic [Rigid Body](../components/rigid-body.md) and a Collider. A Dynamic Rigid Body, such as a raft or a crate on a lift, carries the actor too.
- Input works as on a floor that stands still: an actor that walks at 500 along a platform that moves at 200 covers 700 in a second.
- **Velocity**, **Speed** and **Is Moving** read the actor's own movement, without the base's. An actor that only stands on a moving platform has a Speed of 0 and plays its idle animation.
- In 3D a base that turns about the vertical also turns the actor. Turn **Turn With Base** off to keep its facing: it still goes round with the base.
- An actor that jumps, or walks off the edge, keeps the base's speed. On a platform with a steady speed it lands on the spot it jumped from. Turn **Keep Base Velocity** off to leave with only its own speed. Upwards, [rising ground](#jumps-from-slopes-and-lifts) adds to a jump either way, and a sinking lift lowers it only while the setting is on.
- **Add Velocity** and **Set Velocity** on a base change the actor's own movement, and the base's comes on top, also when they throw the actor into the air. Turn **Keep Base Velocity** off to throw it with that velocity alone. In the air, **Set Velocity** and **Stop Immediately** replace all of it.
- A base the actor only touches at its side pushes it but does not carry it. A wall in the way stops the actor while the base goes on under it.
- A base that is destroyed or [streamed out](../scenes/streaming.md) leaves the actor in the air. One moved by a [Teleport](../scripting/class/teleport.md) leaves the actor behind, as does one that goes [too fast for physics](index.md#moving-a-kinematic-body).
- An actor in free movement, without gravity, stands on nothing and is not carried.

[Get Movement Base](../scripting/class/get-movement-base.md) returns the actor and the component that it stands on.

Nothing about the base is saved: a loaded game puts the actor where the save says, and it stands on what is there.

## Movement without gravity

Movement moves the actor freely when the gravity it uses is zero. That gravity is the scene's gravity times one **Gravity Scale**:

| Setup | Gravity Scale that counts |
| --- | --- |
| No Rigid Body, or Kinematic | **Gravity Scale** on Movement |
| Dynamic Rigid Body | **Gravity Scale** on the Rigid Body |

A scene with no downward gravity moves every Movement actor freely. Movement checks every physics step, so changing Gravity Scale during Play switches at once.

Without gravity:

- Input steers every axis toward **Max Speed**: X and Y in 2D, and X, Y and Z in 3D. Combined input is still limited to full strength. **Acceleration** applies while input is held and **Braking** when it stops, at full strength; **Air Control** is not used.
- The actor never counts as grounded. **Is Grounded** stays off and **Is in Air** stays on, also for a top-down character that walks, so drive its animations from **Is Moving** or **Speed**. **Jump** does nothing, and **Jump Speed** and **Max Fall Speed** are not used. An actor that was standing when gravity turned off runs Left Ground once.
- Speed, Is Moving, and Event On Movement Started and Stopped include vertical movement.
- The actor still stops at walls and slides along any surface it presses into, however steep. Nothing snaps it down to the ground.
- In 2D, **Convert Input** turns a 2D axis into X and Y with the same **Dead Zone** and **Input Scale**, so a top-down character moves in all four directions. A 1D value still gives X only.
- In 3D, Convert Input still gives X and Z. To fly up and down, add a Y part to the direction you pass to **Set Movement Input** or **Add Movement Input**, such as from a second axis.

## Movement with a Rigid Body

The [Rigid Body](../components/rigid-body.md)'s **Motion Type** decides who moves the actor.

- **No Rigid Body, or Kinematic.** Movement moves its own capsule with collision and its own gravity. [Add Impulse](../scripting/class/add-impulse.md) adds the impulse divided by the actor's mass to Movement's velocity: 1 without a Rigid Body, or the Kinematic Rigid Body's **Mass**. A launch pad can launch a walker this way. In 3D the capsule pushes a Dynamic Rigid Body it walks into to about its own speed, however heavy the body, and follows as it gives way; in 2D the body stops it like a wall.
- **Dynamic.** Physics moves the actor, and Movement steers it every physics step. It moves the body's horizontal speed toward the input using **Max Speed**, **Acceleration**, **Braking** and **Air Control**, and leaves the vertical speed to physics. With the Rigid Body's **Gravity Scale** at 0 it steers the vertical speed too ([without gravity](#movement-without-gravity)). The Rigid Body's mass, **Gravity Scale**, damping, collisions and impulses all apply.
- **Static.** A static body cannot move, so Movement stops and **Compiler Results** warns.

With a Dynamic Rigid Body:

- **Jump** adds **Jump Speed** while the actor is grounded, with **Coyote Time** and **Jump Buffer Time**. **Max Fall Speed** limits the downward speed.
- The actor keeps the shape of its [Colliders](../components/collider.md) or Mesh collision. With no solid shape, Movement adds its capsule from **Radius** and **Height**.
- The body stays upright. Collisions and impulses never turn it, in 3D or 2D, so set its facing from a graph.
- The actor counts as grounded when a short check below it finds a surface no steeper than **Max Slope Angle**, within **Ground Snap Distance**. Is Grounded, Is in Air, Landed, Left Ground and Jumped work as without a Rigid Body. Velocity, Speed and Is Moving read the body's velocity, on [moving ground](#moving-ground) without that of the ground.
- In 2D, horizontal means X and up means Y.
- Add Impulse pushes the body. Movement then slows it at the **Braking** rate, or **Acceleration** while input is held.
- Give the actor's Collider a Friction of 0 to keep it from sticking to walls. Without a Collider, the capsule has no friction.
- The check below the actor ignores collision layers, so a surface on a layer the actor does not collide with can still count as ground.

## Movement and a Ragdoll

A [Ragdoll](../components/ragdoll.md) may sit on the same actor. While it is active the limp body has the actor and Movement rests; when you turn it off, the character stands up where the body lies and Movement goes on. See [With a Ragdoll](../components/movement.md#with-a-ragdoll).

## Gotchas

- Do not combine Movement with a Nav Agent, Water Buoyancy, a second Movement or a Static Rigid Body on the same actor; **Compiler Results** warns that Movement cannot simulate.
- Without a Rigid Body, or with a Kinematic one, Colliders and Mesh collision on the same actor do not change the capsule. Actor scale does not resize it either; set **Radius** and **Height**.
- Movement covers walking and jumping, and free movement without gravity.
- [Move Character](../scripting/class/move-character.md) is not Movement: ground that moves sideways does not carry an actor moved by it in a 3D scene.
- For a simple sliding move without Movement, use [Move Character](../scripting/class/move-character.md) on an actor with a Kinematic Rigid Body and a Collider.

## Related

- [Movement component](../components/movement.md)
- [Input](../input/index.md)
- [Collision](collision.md)
