---
component: ParticleComponent
---

# Particle

Plays a Particle System from an actor.

## Add it

Select an actor, then choose **Add Component > Particles > Particle**. You can also place a ready-made actor from **Place Actors > Basic > Particle**.

## Settings

| Setting | Description |
| --- | --- |
| Particle System | The [Particle System](../assets/particle-system.md) to play. A graph that sets it plays the new one at once, whatever **Play on Start** says; set to None, the effect goes. |
| Play on Start | Starts the effect when Play begins. Default on. |
| Retrigger | What **Play** does while the effect is still on screen. **Overlap** (default) stops the earlier run emitting and lets its particles finish while a new run starts, keeping up to three earlier runs; a looping system that is playing keeps playing. **Restart** cuts the effect and starts again. |
| Sorting Layer | The layer the particles draw on. Default **Default**. |
| Order in Layer | Order within the layer. Default 0. |
| Parameters | One row per [parameter](../graphics/particles.md#parameters) of the Particle System, at the System's default (slightly greyed). Edit a value to override it for this actor; **Reset** goes back to the default. Shown only when the System has parameters. |

## Scripting

Call the component's own functions on a reference to it: in a Class, its entry under **Components**; in a Scene Script, its **Get** node under **Scene Actors**; on any other actor, [Get Component](../scripting/class/get-component.md). A Particle placed from **Place Actors** is a **Particle Actor**, which has these functions itself ([Default actors](../scenes/actors.md#default-actors)).

| Function | What it does |
| --- | --- |
| Play | Starts the Particle System. **Retrigger** decides what happens to a run still on screen. |
| Restart | Cuts the particles on screen and plays from the start, whatever **Retrigger** says. |
| Stop | Stops emitting. Live particles finish their lifetime. |
| Is Playing | Whether the component is playing. |
| Emit Burst | Emits **Count** extra particles from every emitter, or only the one at **Slot**: 0 is the first of the System's **Emitters**, and -1 (the default) means all. At most an emitter's Capacity at once. Does nothing unless the component is playing. |
| Set Float Parameter, Set Vector2 Parameter, Set Vector3 Parameter, Set Color Parameter | Sets a [parameter](../graphics/particles.md#parameters) of the System by **Name** while it plays, without restarting. Not saved. |
| Get Float Parameter, Get Vector2 Parameter, Get Vector3 Parameter, Get Color Parameter | The value set while playing, else the component's override, else the System's default. **Found** is false when the System does not declare **Name**. |
| Reset Parameter | Drops the value set while playing, back to the override or the default. |

- In a Class graph, the **Name** pin lists the parameters of the type the function takes, from the Systems of the Class's Particle components.
- Setting **Retrigger**, **Sorting Layer** or **Order in Layer** from a graph starts an effect that is playing from the beginning. A stopped one stays stopped.
- A Float value fills every component of a Vector or Color parameter; a Vector2 parameter takes X and Y.
- A name the System does not declare is ignored, with one warning per name.
- [Event On Particles Finished](../scripting/class/event-on-particles-finished.md) runs when the component stops playing: a Particle System that does not loop ran out, or **Stop** was called, and the last particles are gone.

## Notes

- Works in world scenes and in Scene Layers.
- Hiding the component ([Set Visibility](../scripting/class/set-visibility.md)) or the actor ([Set Actor Hidden in Game](../scripting/class/set-actor-hidden-in-game.md)) hides the effect: it draws nothing and emits nothing new until it shows again.
- The actor's transform is where the particles are emitted from. Its scale scales the effect ([Actor scale](#actor-scale)).
- Sorting Layers are listed back to front in **Project Settings > Game > Sorting Layers**. Particles still draw after opaque meshes and before blended ones, whatever their layer, except over a see-through Sprite or Tilemap that an opaque one of its Z-Order covers, and those behind it that touch it ([Draw order](../2d/index.md#draw-order)).
- For one-off effects that need no actor of their own, use [Spawn Particles at Location](../scripting/class/spawn-particles-at-location.md) or [Spawn Particles Attached](../scripting/class/spawn-particles-attached.md).

## Actor scale

The actor's scale scales the whole effect: an effect made at scale 1 and placed at scale 2 is the same effect, twice as large, with the same shape and timing.

- **Scales:** particle size (Size, Scale and the size curve, and the sizes a Particle Graph sets), the emitter shape, Speed, Speed Limit and Gravity. Gravity scales with the rest so that particles follow the same paths, only larger: a fountain at scale 2 rises twice as high and lands twice as far.
- **Does not scale:** lifetime, spawn rate and bursts, Drag and Speed Over Life (fractions), rotation and color.
- A non-uniform scale stretches the shape along each axis and sizes particles and scales Gravity by the geometric mean of the three axes (the cube root of their product: 2 for a scale of 8, 1, 1), so the result is close to, but not exactly, a stretched copy. A scale of 0 on any axis shows nothing.
- A negative scale mirrors the shape and the directions particles launch in, so a fountain at a negative Y scale launches downward. Size and Gravity count it as positive.
- When the scale changes while the effect plays, particles emitted from then on use the new size; particles already on screen keep their size, while Gravity and Speed Limit change for every particle at once.
- In a Particle Graph, the Gravity node scales with the actor. Other values the graph computes itself, such as Update Direction or Update Position, are not rescaled in World Space.
- Effects started by a Spawn Emitter node take the scale of the effect that spawned them.

## Related

- [Particles](../graphics/particles.md)
- [Particle System](../assets/particle-system.md)
