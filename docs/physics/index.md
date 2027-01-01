# Physics

Physics makes actors fall, collide and push each other while the game runs, in 3D or 2D scenes.

## Choose the physics world

Each scene simulates one physics world. Select nothing in the scene to show **Scene Settings** in the **Inspector**, then set:

| Setting | Description |
| --- | --- |
| Physics World | **3D (Havok)** or **2D (Rapier)**. New scenes follow their 3D or 2D viewport. |
| Gravity | World gravity in units per second squared. Default 0, -981, 0 (9.81 m/s² down). |

A script can change the scene's **Gravity** while the game runs. Every Dynamic body wakes then, also one that lay still, except with a **Gravity Scale** of 0; setting the value it already has wakes nothing.

A 2D world simulates on the X/Y plane. Bodies in a Scene Layer never collide with bodies in the scene.

## Physics steps and frames

Scripts run once per displayed frame, but physics simulates in fixed steps, 60 a second by default, so it behaves the same at any frame rate. Each frame runs the steps the time since the last frame owes: at 30 frames a second most frames run two steps, at 120 about every other frame runs one, and a frame can run none. A long frame runs at most four steps; the rest of its time is dropped, so the game slows down instead of jumping ahead.

Set both in **Project Settings > Physics > Simulation**. They apply to every scene, in Play, Preview Build and exported games:

| Setting | Description |
| --- | --- |
| **Physics Rate** | Physics steps per second, 30 to 240 Hz. Default 60. A higher rate keeps fast bodies and stacks steadier and costs more processing every second; the frame rate does not change it. |
| **Max Physics Steps per Frame** | The most steps one frame runs, 1 to 8. Default 4. It also sets the longest **Delta Seconds** a frame gives scripts: this many steps at the Physics Rate, 4 ÷ 60 ≈ 0.067 seconds by default. Lower it if slow frames should slow the game sooner rather than spend longer catching up. |

**Step** and **Next Frame** ([Debugging](../debugging/index.md)) advance one frame of exactly one physics step, whatever the rate.

- Moving bodies, Movement characters and ragdolls, every bone together with the actor, are shown between their last two physics steps, blended by how far the frame is into the next step, so they move smoothly at any refresh rate. What you see is up to one physics step behind the simulation.
- Scripts read the pose that is shown: [Get Actor Location](../scripting/class/get-actor-location.md) on a falling body, or a camera that follows it, moves as smoothly as the body is drawn. Traces and overlaps see the last step instead (see [Traces and queries](collision.md#traces-and-queries)).
- An actor that a script moves, with **Set Actor Location**, **Teleport** or **Move Character**, is drawn at its new place at once; its body is blended again from there once physics moves it.
- **Save Game** stores where the last physics step left a body, not the blended pose.
- A small, fast body, such as a thrown ball, stops at a thin wall rather than passing through it between two steps: both physics worlds look ahead along a body's motion. No setting is needed. Triggers differ: a 3D body overlaps a thin trigger it flies through, and a 2D body only one it is in at the end of a step. Make a 2D trigger at least as thick as the way a body goes in a step: its speed divided by the **Physics Rate**.
- [Event On Hit](../scripting/class/event-on-hit.md) and the overlap events run after each step, so a frame can deliver several or none.
- [Event Physics Tick](../scripting/class/event-physics-tick.md) runs before each step, so it too runs several times in some frames and not at all in others. It reads where the last step left each body, not the blended pose.
- Movement keeps the input your scripts give in a frame for every step of that frame. See [Movement](movement.md).

## Make an actor simulate

An actor needs a **Rigid Body** and at least one **Collider** on the same actor. A Collider on an actor with no Rigid Body (and none of the [sources below](#collision-without-a-rigid-body)) is not simulated: it blocks nothing, raises no events and is not found by traces. For a trigger volume or a fixed collider, add a Rigid Body and set its **Motion Type** to **Static**.

1. Select the actor and choose **Add Component > Physics > Rigid Body**.
2. Choose **Add Component > Physics > Collider**. A new Collider is sized to fit the actor's primitive Mesh and placed on it.
3. Set the Rigid Body's **Motion Type**.
4. Press **Play**.

| Motion Type | Use it for |
| --- | --- |
| Static | Floors, walls and props that never move. |
| Kinematic | Platforms and doors moved by scripts or animation. They push and carry dynamic bodies but ignore forces. See [Moving a Kinematic body](#moving-a-kinematic-body). |
| Dynamic | Objects moved by gravity, impulses and collisions. |

On dynamic and kinematic bodies you can also set **Mass** (at least 0.001), **Gravity Scale**, **Linear Damping** and **Angular Damping**. A static body hides these rows.

Collider shapes are **box**, **sphere**, **capsule** and **cylinder** in 3D, and **box2d**, **circle** and **capsule2d** in 2D. Each Collider also has **Friction** (default 0.5), **Restitution** (bounciness, default 0), **Is Trigger**, **Collision Preset**, **Layer** and **Collision Responses** (Ignore, Overlap or Block per layer). See [Collision](collision.md).

## Collision without a Rigid Body

These sources create a static body on their own, so they need no Rigid Body:

- A **Mesh** with **Collision** set to **Use Simple Collision** (the Model's simple shapes) or **Use Complex Collision** (its visible triangles, in the rest pose). 3D only. A shape (**Box**, **Sphere**, **Cylinder**, **Plane** or **Ground**) from **Place Actors** starts at **Use Simple Collision** in a Scene with a 3D physics world, and so does a placed Model whose file has [collision meshes](../assets/model.md#collision-meshes). Other new Mesh components, such as one from **Add Component**, start at **No Collision**.
- A **Blocking Volume** from **Place Actors > Gameplay > Blocking Volume**: an invisible box the size of the actor's scale.
- A Tilemap with collision layers, enabled Landscape collisions and a Dynamic Runtime Mesh with **Enable Collision**.

A Collider on the same actor adds its shape to that static body, so it can be a trigger volume without a Rigid Body. A **Mesh** set to **No Collision** supplies no body, so its Collider still needs a Rigid Body.

A Mesh set to **Use Simple Collision** builds a body only when its Model has simple collision shapes. They come from the [collision meshes](../assets/model.md#collision-meshes) in the Model's file, or from its hull. A Model imported with a skeleton and no collision meshes starts with none: add shapes in the Model's **Colliders**, or use **Use Complex Collision**. Mesh collision is 3D only.

::: tip
A shape that is only for show, or one that others should pass through, needs no body: set its Mesh **Collision** to **No Collision**.
:::

## Check your setup

- **Compiler Results** warns when:
  - a Collider has no Rigid Body, Mesh collision or other source of a body, so it is not simulated;
  - a Rigid Body has no shape to collide with: no Collider and no Mesh collision;
  - a Mesh is set to **Use Simple Collision** but its Model has no simple collision shapes, so it produces no collision;
  - a Mesh in a 2D scene has collision on, which only 3D physics supports. A Class does not know its scene, so only Scenes get this check.
- Tap a warning to select its actor, or double-tap it to also frame the actor in the **Viewport**.
- The editor draws the Collider outlines of what is selected. Turn on **Show Collisions** in the viewport's **View** menu (<kbd>Alt</kbd>+<kbd>C</kbd>) to see every Collider, and Mesh collision.
- Turn on a Collider's **Render in Game** to draw its outline during Play, or type `showcollision` in the [console](../debugging/console.md).

## Drive physics from scripts

- [Add Impulse](../scripting/class/add-impulse.md) pushes a dynamic body. **Strength** defaults to 1.
- [Add Force](../scripting/class/add-force.md) and [Add Torque](../scripting/class/add-torque.md) push and twist a dynamic body for one frame; call them every frame for a steady push.
- [Event Physics Tick](../scripting/class/event-physics-tick.md) runs before every physics step with the step's length. Put forces that depend on a body's position or speed there (springs, hover, drag, vehicles), so they act once per step on the body where the step starts and behave the same at any frame rate. Keep input, cameras, materials and the user interface in **Event Tick**.
- [Set Physics Linear Velocity](../scripting/class/set-physics-linear-velocity.md) and [Set Physics Angular Velocity in Degrees](../scripting/class/set-physics-angular-velocity-in-degrees.md) set how fast a body moves and spins; their **Get** nodes read it.
- [Set Motion Type](../scripting/class/set-motion-type.md) switches a body between Dynamic, Kinematic and Static, for example to start or stop simulating it.
- [Set Lock Position](../scripting/class/set-lock-position.md) and [Set Lock Rotation](../scripting/class/set-lock-rotation.md) stop a Dynamic body moving along, or turning about, chosen world axes, as the Rigid Body's **Lock Position** and **Lock Rotation** do.
- These nodes act from [Event Begin Play](../scripting/class/event-begin-play.md) on: an actor's body exists before its Begin Play runs, including an actor spawned while the game runs.
- Velocity, impulse, force and torque move only a Dynamic body. On a Static or Kinematic Rigid Body they do nothing, and Play warns once per actor and node in the **Output Log** and the **Preview Session Report**.
- Setting a Rigid Body or Collider variable from a graph, such as **Mass** or **Is Trigger**, applies during Play.
- Moving an actor with a Dynamic or Static body from a script puts the body at the new place. A Kinematic one is moved there instead, as below.

### Moving a Kinematic body

A script moves a Kinematic body with a node such as [Set Actor Location](../scripting/class/set-actor-location.md) or [Tween Actor Location](../scripting/class/tween-actor-location.md), or a Timeline does, a little every frame. The next physics step takes the body to its new place at the speed that needs, so a lift carries the Dynamic bodies on it and a door pushes those in its way. Nothing stops the body itself, not even a wall.

- A slow frame runs several physics steps, and they share the way. Between them, in [Event Physics Tick](../scripting/class/event-physics-tick.md) and in hit and overlap events, the actor is where the last step took it. A move made there goes the whole way in the next step. It replaces only what it changes: along an axis it writes, or for the turn when it writes that, the frame's way ends where it says, and the rest goes on.
- What is attached to the body goes along with it, triggers too.
- A character that [Movement](movement.md) moves stands on a lift that rises or sinks. One that sinks by more than its **Ground Snap Distance** in a physics step, which is 600 units a second at the default settings, leaves it in the air, and it falls after the lift. A platform that moves sideways or turns carries it along ([moving ground](movement.md#moving-ground)).
- A script that moves the body and turns it Dynamic in the same event, such as one that lets a held object go, lets it fall from its new place. It keeps the speed of its last physics step, as a body does that is let go without a move, so a thrown object flies on.

- A move of 1 meter in one frame is a hit at 60 meters per second, and hurls what it meets in 3D. For an instant move, turn on **Teleport** on the node, or use the [Teleport](../scripting/class/teleport.md) node: the body, and each Kinematic one attached to it, pushes nothing and leaves what stood on it behind.
- A body that would have to go faster than 200 meters per second to get to its new place, or turn faster than 15 turns per second, is put there instead, as a Teleport does. At the default **Physics Rate** of 60, that is further than 3.33 meters or more than 90 degrees in one step.

## Scene Layers

Scene Layers have no physics by default. Turn on **Enable Physics** in the layer's settings to simulate its Rigid Bodies and Colliders in a separate 2D world with its own **Gravity**. See [Scene Layers](../scenes/scene-layers.md).

## In this section

- [Collision](collision.md): layers, hit and overlap events, traces and queries.
- [Movement](movement.md): character movement and jumping.
- [Constraints and Ragdolls](constraints.md): joints between bodies and skeletal ragdolls.
