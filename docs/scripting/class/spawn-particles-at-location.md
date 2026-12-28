---
node: particles.spawnAtLocation
---

# Spawn Particles at Location

Plays a Particle System once at a place in the world, without an actor class of its own.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| System | Particle System | The Particle System to play. Required: with none chosen, **Compiler Results** shows an error. A wired Particle System that is None when the node runs spawns nothing, leaves **Effect** None and is reported once in the **Output Log**. |
| Location | Vector3 | Where the effect plays: in world space, relative to the Scene Streaming actor when the graph runs in a streamed Scene, or in the layer's space when it runs in a [Scene Layer](../../scenes/scene-layers.md). |
| Rotation | Rotator | The effect's rotation. |
| Scale | Vector3 | The effect's scale. Default (1, 1, 1). |
| Auto Destroy | Bool | Removes the effect when it finishes or is stopped. Default on. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Out | Exec |  |
| Effect | Actor Reference | The effect, ready at once: you can stop it, burst it or move it in the same frame. Empty when nothing was spawned. |

## Notes

- From a graph in a [streamed Scene](../../scenes/streaming.md), **Location**, **Rotation** and **Scale** are relative to the Scene Streaming actor, the space [Get Actor Location](get-actor-location.md) reads for that Scene's actors, so the location of an actor there plays the effect on it. The effect belongs to the streamed Scene and is removed when it unloads.
- From a graph in a Scene Layer (the layer's own script, or an actor or component in the layer), the effect plays in that layer and is removed with it. To play one in the main Scene from there, use [Spawn Particles Attached](spawn-particles-attached.md) with an actor of the Scene.
- **Effect** carries one [Particle](../../components/particle.md) component. Use [Get Component](get-component.md) on it to call **Stop**, **Emit Burst** or the parameter functions.
- A looping Particle System with **Auto Destroy** plays until its Particle component's **Stop** is called; it then finishes its particles and is removed.
- Up to 256 spawned effects play at once. Beyond that the oldest one stops and is removed, and a warning is logged once.
- A **System** that has not loaded yet (a Soft reference) loads first: **Effect** is returned at once and starts playing once the system has loaded. A warning names it the first time; if it fails to load, the effect is removed and an error is logged. See [Soft and Hard assets](../variables.md#soft-and-hard-assets).
- An effect plays as soon as it can draw. The first time a System plays that nothing prepared ahead, it starts a few frames late while it prepares, and the rest of the game keeps drawing; later spawns start at once. A Scene's load prepares the Systems it holds, and [Load Asset (Async)](load-asset-async.md) prepares one ahead ([Effects that play for the first time](../../graphics/particles.md#effects-that-play-for-the-first-time)).
- If **System** is not a Particle System, nothing is spawned, **Effect** is empty and a warning is logged.
