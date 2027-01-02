# Particles

Particle effects such as sparks, smoke and magic are built from emitters grouped into a Particle System, then played by a [Particle](../components/particle.md) component in the scene.

## The three assets

| Asset | What it is |
| --- | --- |
| [Basic Particle Emitter](../assets/particle-emitter.md) | An emitter built from a stack of modules. No scripting. Runs on the GPU when the device supports it. |
| [Particle Graph](../assets/particle-graph.md) | An emitter built as a node graph, for custom per-particle logic. Always runs on the CPU. |
| [Particle System](../assets/particle-system.md) | Up to 8 emitters of either kind, played together. This is what the Particle component plays. |

Create them in the **Content Browser** from the **Visual Effects** group of the **New Asset** menu.

## Make an effect

1. Create a [Material](materials.md) and set its **Domain** to **Particle**. Wire [Particle Color](../scripting/material/particle-color.md) into [Particle Output](../scripting/material/particle-output.md), and sample a texture with [Texture Sample](../scripting/material/texture-sample.md) if you want one.
2. Create a **Basic Particle Emitter** and pick that Material in its **Emitter** module. The default settings make a small fountain.
3. Create a **Particle System** and add the emitter under **Emitters**.
4. Open **Place Actors > Basic > Particle** and pick the System in **Particle System**.

Particles play in Play and in the asset previews. In the scene viewport you see the particle icon only.

## Look

Emitters have no texture field: an emitter's look is its particle Material. An emitter without a Material does not render, and its preview shows **No Material** with **Pick Material**.

| Setting | Options |
| --- | --- |
| **Blend Mode** | **Additive** (default), **Normal**, **Alpha Additive**, **Multiply**, **Subtract** |
| **Billboard** | **Camera Facing** (default), **Y Axis**, **Stretched** (stretches along velocity; Scale Y sets the length) |

A particle Material can also follow each particle: [Particle Relative Time](../scripting/material/particle-relative-time.md), [Particle Speed](../scripting/material/particle-speed.md), [Particle Direction](../scripting/material/particle-direction.md), [Particle Position](../scripting/material/particle-position.md) and [Particle Size](../scripting/material/particle-size.md) say what it is doing, and [Dynamic Parameter](../scripting/material/dynamic-parameter.md) reads four numbers the emitter gives it.

The emitter sets blending, so particle Materials have no Blend Mode of their own.

## Basic Particle Emitter

The **Inspector** shows the modules in stages. Modules with a switch keep their values while off.

| Stage | Modules |
| --- | --- |
| Emitter | **Emitter**: Material, Capacity (16 to 4096, default 256), Loop (Infinite or Once), Duration, Pre Warm |
| Spawn | **Spawn Rate**, **Bursts** (up to 8 entries with Time, Count, Cycles and Interval) |
| Shape | **Shape**: Point, Box, Sphere, Hemisphere, Cylinder or Cone, and the [direction](#shape-and-direction) particles launch in |
| Initialize | **Initialize Particle** (Lifetime, Speed, Size, Color), **Scale**, **Rotation** |
| Over Life | **Speed Over Life**, **Speed Limit**, **Drag**, **Dynamic Parameters** (Param 1 to Param 4) |
| Forces | **Gravity** (Acceleration, default 0, −981, 0 cm/s², and **Local Gravity**) |
| Render | **Render**: Blend Mode and Billboard |

### Shape and direction

Sphere, Cylinder and Cone have a **Direction** setting. Hemisphere is always Radial, and Point and Box always Directed.

| Direction | How particles launch |
| --- | --- |
| **Radial** | Outward: from the centre of a Sphere or Hemisphere, the axis of a Cylinder or the tip of a Cone. **Direction Randomizer** scatters them, from 0 (straight out) to 1. |
| **Directed** | In a random direction between **Direction Min** and **Direction Max**, picked separately for each axis. A longer direction launches faster. |

- **Radius Range** sets how deep in the shape particles appear: 0 only on its surface, 1 in all of it.
- **Height Range** of a Cone does the same from its open end down: 0 only at the wide end, 1 along its whole height. **Emit From Spawn Point Only** starts every particle at the tip.

### Values

Many values can be a **Constant**, a **Random Range** or a **Curve** (a **Gradient** for color). Rate and Lifetime curves run over the emitter's loop; other curves run over each particle's life. Particle curves and gradients use the same editors as [curve values](../scripting/curves-and-ranges.md#edit-curves-in-the-inspector), limited to 2 to 8 Linear keys between 0 and 1 with the first and last key fixed in time.

| Value | Modes | Curve runs over |
| --- | --- | --- |
| Spawn Rate | Constant, Curve | Emitter loop |
| Lifetime | Random Range, Constant, Curve | Emitter loop |
| Speed | Random Range, Constant, Curve | Particle life |
| Size | Random Range, Constant, Curve | Particle life |
| Color | Gradient, Constant, Random Range | Particle life |
| Scale X, Scale Y | Constant, Random Range | No Curve |
| Start Rotation | Random Range, Constant | No Curve |
| Rotation Speed | Constant, Random Range, Curve | Particle life |
| Speed Over Life, Speed Limit, Drag | Constant, Curve | Particle life |
| Param 1 to Param 4 | Constant, Random Range, Curve | Particle life |

- A **Random Range** gives every new particle a number of its own, however long the emitter runs, so an effect does not repeat its pattern. Each start of an emitter looks different. An emitter has no seed that would make two starts alike. Each value has a number of its own, on the GPU as on the CPU: an effect made earlier that gives several values a Random Range looks different on the GPU now, because those values no longer rise and fall together.
- **Gravity** pulls along the world's axes, so particles fall down however the actor stands, in World and in Local Space. Turn on **Local Gravity** to make it turn with the actor in a Local Space Particle System, for example for an effect that belongs to a ship's own floor. It changes nothing in World Space.
- A **Speed** curve is the particle's speed in centimetres per second at each point of its life. It behaves like a Constant Speed of its first key (its highest key when it starts at 0) with a **Speed Over Life** curve: Gravity, Speed Limit and Drag act the same way, and when Speed Over Life is on as well, the two curves multiply.
- **Speed Limit** slows particles that move faster than **Limit**. While a particle is above it, every frame multiplies its speed by **Damping** (0 to 1, default 0.4): 0 stops it at once, values just under 1 slow it gently, and 1 never slows it. Low values can leave it slower than Limit, and because the slowing goes by frames, it takes longer at a lower frame rate.
- **Drag** takes off a share of the speed for as long as it applies: a constant 0.5 moves particles at half their speed all along. To slow them down over time, use a Drag curve or **Speed Over Life**.
- **Dynamic Parameters** are four numbers for the emitter's Material, which reads them with a [Dynamic Parameter](../scripting/material/dynamic-parameter.md) node: each can be anything from -10,000 to 10,000, and a Random Range gives each particle one number it keeps. While the module is off, the Material uses its own **Default Value**. In a Particle Graph, [Update Dynamic Parameters](../scripting/particle/update-dynamic-parameters.md) sets them.
- **Scale X**, **Scale Y** and **Start Rotation** are set when a particle is born and keep that value, so they have no Curve. Use a Size curve to grow or shrink particles, and a Rotation Speed curve to change how fast they turn.

- Units are seconds, centimetres (world units), centimetres per second and degrees.
- A **Burst** emits **Count** particles at **Time** in the loop, **Cycles** times, **Interval** seconds apart. Cycles 0 repeats until the loop ends.
- **Pre Warm** starts an Infinite emitter as if it had already run for that many seconds, up to 10. It emits at the Spawn Rate and Lifetime the loop starts with and leaves out Bursts, so an emitter with only Bursts, or a Spawn Rate curve that starts at 0, starts empty. An effect that starts hidden pre-warms when it first shows. It is not available for Once.
- At **Capacity**, a new particle replaces the oldest one on the GPU, while the CPU emits none until one dies. Set Capacity to at least the Spawn Rate times the longest Lifetime, plus the Bursts, and both look the same.
- If the device cannot run the emitter on the GPU, it runs on the CPU with at most 512 particles.

## Particle Graph

A Particle Graph opens with **Graph**, **Preview**, **Inspector** and **Compiler Results**. The particle passes along a chain from [Create Particle](../scripting/particle/create-particle.md), through a shape such as [Sphere Shape](../scripting/particle/sphere-shape.md) and update nodes such as [Apply Velocity](../scripting/particle/apply-velocity.md) and [Update Color](../scripting/particle/update-color.md), to [Emitter Output](../scripting/particle/emitter-output.md).

- Inputs of Create Particle are read once when a particle is born. Inputs of update nodes are read every frame.
- Select **Emitter Output** (or nothing) to set Material, Capacity, Loop, Duration, Pre Warm, Blend Mode, Billboard and **Emit Rate**.
- Particle Graphs run on the CPU. Capacity can go up to 4096, but more than 512 particles costs more on iPad.
- While the graph has errors, Preview keeps showing the last valid version.
- [Attractor](../scripting/particle/attractor.md) and [Gravity](../scripting/particle/gravity.md) add forces. Particle Graph pages are listed in the [particle node reference](../scripting/particle/index.md).

## Particle System

| Setting | Description |
| --- | --- |
| **Space** | **World** (default): particles stay where they were emitted. **Local**: particles move with the actor, while Gravity still falls down the world unless the emitter turns on **Local Gravity**. |
| **Preview Skybox** | Shows the default sky behind the System's preview. Editor only. |
| **Emitters** | Up to 8 emitters, in order. The same emitter can appear more than once. |

The Preview has **Restart**, **Loop Preview** and **Play / Pause**, plus badges showing where it runs (**GPU**, **CPU** or both) and how many particles are alive. With **Loop Preview** on (the default), a run that ends, because every emitter is **Once**, replays about half a second later; a paused preview waits. The choice applies to every particle preview.

## Parameters

A parameter is a named value an emitter reads, such as an intensity or a tint, that can change while the effect runs without rebuilding it.

- A **Particle Graph** reads each parameter with a [Parameter](../scripting/particle/parameter.md) node. Add one from **Add Node** under **Parameter**, or right-click a constant node and choose **Convert to Parameter**; select the node to edit its name, type and default.
- A **Particle Graph** can also read a value the whole game shares with a [Global Parameter](../scripting/particle/global-parameter.md) node: one parameter of a [Global Parameter Collection](../assets/global-parameter-collection.md), which any Class graph can set and every emitter and Material that reads it follows.
- A **Basic Particle Emitter** binds fixed targets, such as **Spawn Rate Scale** or **Color Tint**, to parameter names in its **Parameters** module.
- A **Particle System** joins its emitters' parameters by name. The first emitter that declares a name sets its type and default; the System can set its own default for each one.

A [Particle](../components/particle.md) component lists its System's parameters under **Parameters** in the **Inspector**: a value edited there overrides the default for that actor. While you Simulate, the Inspector of the running Particle component edits the playing values; those changes are not saved.

During Play, a Particle component's **Set Float Parameter**, **Set Vector2 Parameter**, **Set Vector3 Parameter** and **Set Color Parameter** functions change a parameter by name on that component; **Reset Parameter** goes back to the default. See [Particle](../components/particle.md#scripting).

## Play particles from scripts

The Particle component's **Play on Start** (on by default) starts the effect when the actor spawns. Otherwise use:

- The Particle component's **Play**, **Restart** and **Stop** functions to start, replay and stop it. Live particles finish their lifetime.
- Its **Set Float Parameter** and other parameter functions to change the effect while it plays.

Every function acts on one Particle component; see [Particle](../components/particle.md#scripting).

Particles freeze while Play is paused.

## Effects that play for the first time

Loading a Scene prepares every Particle System the Scene can play, including the ones only a script spawns, before its first frame. So does a latent load that brings one in later ([Load Asset (Async)](../scripting/class/load-asset-async.md), or the load before a Spawn Actor): it finishes once the effect is ready.

An effect nothing prepared ahead (a Soft System spawned before anything loaded it) prepares when it first plays. The game keeps drawing and running meanwhile, and the effect starts, and plays its whole duration, once it is ready, usually a few frames later. Each later spawn of it starts at once.
