---
asset: ParticleEmitter
---

# Basic Particle Emitter

A particle emitter built from a stack of modules for spawning, shape, motion and color, with no scripting.

## Create

In the **Content Browser**, choose **New Asset > Visual Effects > Basic Particle Emitter**. An emitter has no texture of its own: its look comes from a [Material](material.md) with the **Particle** domain, picked in the **Emitter** module.

## Editor

Double-tap the asset to open it. The window has **Preview** and an **Inspector**.

- **Preview** plays the emitter. **Restart**, **Loop Preview** and **Play** or **Pause** are at the top, with badges for where it runs (**GPU** or **CPU**) and how many particles are alive. On the GPU that count is approximate (**~**): it includes particles waiting to appear again, so it can read as the full Capacity. **Loop Preview** (on by default) replays a **Once** run about half a second after it ends; turn it off to replay only with **Restart**. The choice applies to every particle preview and is not saved in the asset. With no Material it shows **No Material** and **Pick Material**.
- The **Inspector** lists the modules in stages. Modules with a switch keep their values while off.

| Stage | Modules |
| --- | --- |
| Emitter | **Parameters**, **Emitter**: Material, Capacity, Loop, Duration, Pre Warm |
| Spawn | **Spawn Rate**, **Bursts** |
| Shape | **Shape** |
| Initialize | **Initialize Particle**, **Scale**, **Rotation** |
| Over Life | **Speed Over Life**, **Speed Limit**, **Drag**, **Dynamic Parameters** |
| Forces | **Gravity** |
| Render | **Render**: Blend Mode and Billboard |

## Settings

The **Emitter** module:

| Setting | Description |
| --- | --- |
| Material | The particle Material that draws the particles. |
| Capacity | The most particles alive at once, from 16 to 4096. Default 256. |
| Loop | **Infinite** or **Once**. |
| Duration | One loop for Infinite, or how long a Once emitter spawns, in seconds. |
| Pre Warm | Starts an Infinite emitter as if it had already run for this many seconds, up to 10. Bursts and the course of a Spawn Rate curve are left out. |

The **Parameters** module binds targets to parameter names, so gameplay can change them while the emitter runs. Tap **Add Binding**, pick a **Target**, and give it a **Parameter Name** and a **Default**. Each target can be bound once; a bound field shows **Bound To** and the name.

| Target | Type | Effect |
| --- | --- | --- |
| Spawn Rate Scale | Float | Multiplies Spawn Rate. |
| Burst Count Scale | Float | Multiplies each burst's Count, rounded and kept within Capacity. |
| Lifetime Scale | Float | Multiplies Lifetime. |
| Speed Scale | Float | Multiplies Speed. |
| Size Scale | Float | Multiplies Size. |
| Color Tint | Color | Multiplies Color. Above 1 a color gets brighter than white, and glows with [Bloom](../graphics/post-processing.md#project-effects). |
| Gravity | Vector3 | Replaces the Gravity module's acceleration while the module is on. |

One name has one type in an emitter: two targets can share a name only when their types match, and then the **Default** of the first one counts for both. A name that another binding uses with a different type gets **_1**, **_2** and so on.

The **Render** module sets **Blend Mode** (default **Additive**) and **Billboard** (default **Camera Facing**). The other modules are described in [Particles](../graphics/particles.md#basic-particle-emitter).

## Related

- [Particles](../graphics/particles.md)
- [Particle System](particle-system.md)
- [Particle Graph](particle-graph.md)
- [Particle component](../components/particle.md)
