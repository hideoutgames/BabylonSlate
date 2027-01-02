# Spatial Audio

Sound Attenuation makes a sound come from a place in the world, getting quieter with distance from the listener.

## Make a sound 3D

1. In the **Content Browser**, choose **New Asset > Audio > Sound Attenuation**. It opens at once.
2. Set **Inner Radius**, **Max Radius** and **Falloff**. The plot at the top shows how volume falls with distance.
3. Open an Audio asset and set **Routing > Sound Attenuation** to the new asset.

Every sound that uses this Audio asset is now spatial. One Sound Attenuation asset can serve many sounds.

## Where sound comes from and where it is heard

- The **listener** is the camera in view: the possessed camera actor, otherwise the scene's [Layer Camera](../graphics/cameras.md#layer-camera), which hears from the centre of its view on the X/Y plane.
- A sound from an **Audio** component plays at its actor and follows it as it moves.
- [Play Sound Attached](../scripting/class/play-sound-attached.md) plays at a component or a bone, by default at the actor running the graph, and follows it as it moves.
- [Play Sound at Location](../scripting/class/play-sound-at-location.md) plays at a fixed point and stays there.
- [Play Sound 2D](../scripting/class/play-sound-2d.md) is never spatial, whatever Sound Attenuation the Audio asset uses.
- Select an actor with an Audio component to see its range in the viewport: a green sphere for **Inner Radius** and a yellow sphere for **Max Radius**.
- Until Play has a camera to hear from, spatial sounds are silent. A sound that starts before then begins silent and takes its volume from the first camera position, never from the middle of the world.

Previewing in the Audio asset editor is never spatial.

## In a 2D scene

In a 2D scene, sounds and the listener are heard on X and Y alone. [Z-Order](../2d/index.md#draw-order) says only what is drawn in front, so it changes nothing about a sound, and neither does the depth of the camera:

- **Distance** and **Doppler** count X and Y.
- The **side** a sound is heard from follows X. Within **Inner Radius** a sound is near the middle, and further away it moves to the side.
- A **Cone** is judged by where the sound points on X and Y. A sound that points along Z, as a Sprite does unless you turn it about X or Y, is heard whole.
- A wall between a sound and the listener [muffles](mixing.md) it whatever depth the wall has, and a room closed in on X and Y has a room's reverb.

In a 3D scene all three axes count.

## Settings

| Setting | Description |
| --- | --- |
| Inner Radius | Within this distance, in world units, the sound plays at full volume. Default 1000 (10 m). |
| Max Radius | Beyond this distance the sound is silent. Default 25,000 (250 m). |
| Falloff | How volume falls between the two radii: **Natural** (default), **Linear**, **Inverse**, **Exponential**, or **Custom** to follow a [Float Curve](../assets/curve.md) you pick as **Falloff Curve**. See [Falloff](../assets/sound-attenuation.md#falloff). |
| Spatialisation | **Equal Power** (default) pans between left and right. **HRTF** models how sound reaches each ear, which works best on headphones. |
| Cone | Makes the sound directional, aimed along the forward (+Z) axis of the actor, or of the component the sound is attached to. Rotate that to aim it. |
| Inner Angle, Outer Angle | Cone only. Full volume inside the inner angle, fading to **Outer Gain** at the outer angle, in degrees. Defaults 90 and 120. |
| Outer Gain | Cone only. Volume outside the outer angle, from 0 to 1. Default 0. |
| Doppler | Raises the pitch of sounds moving towards the listener and lowers it as they move away. |
| Doppler Factor | Doppler only. Strength of the effect. Default 1. |

## Gotchas

- Distances are in world units, and actor scale does not change them.
- A spatial sound with no actor to play from plays without position, and a warning is logged.
- Sounds already playing take up an edited Sound Attenuation or Falloff Curve when Play next loads content, such as a Scene; an edit made while playing does not change them at once.
- A looping sound beyond **Max Radius** keeps playing silently and still counts toward **Max Concurrent Voices**; it is among the first to stop when the limit is reached. See [Audio budget](index.md#audio-budget).
- To muffle sounds behind walls, enable **Muffle Through Walls** on their channel. See [Mixing](mixing.md).

## Related

- [Sound Attenuation](../assets/sound-attenuation.md)
- [Audio component](../components/audio.md)
- [Cameras](../graphics/cameras.md)
