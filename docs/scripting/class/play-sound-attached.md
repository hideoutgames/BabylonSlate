---
node: audio.playAttached
---

# Play Sound Attached

Plays an Audio asset on a component, or one of its actor's bones, and keeps the sound there as it moves.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Sound | Audio Asset | With none chosen or connected, the node plays nothing and **Handle** names no sound; **Compiler Results** shows a warning. |
| Attach to Component | ActorComponent Reference | The component the sound follows. With nothing connected, or None, it follows the root of the actor running the graph. In [Code](../code.md) it can also be an actor, for its root. |
| Bone | String | A bone or [socket](../../assets/skeleton.md#sockets) of that actor's model to follow, typed or picked with the list button. Leave it empty to follow the component. |
| Location | Vector3 | Where the sound is, read as **Location Type** says. |
| Rotation | Rotator | Where the sound points, read as **Location Type** says. It matters to a Sound Attenuation with a **Cone**. |
| Location Type | AttachLocationType | **Keep Relative Offset** (default): **Location** and **Rotation** are an offset from the component or bone, in its own axes, with the actor's scale. **Keep World Position**: they are a point and a direction in the world, where the sound starts, and from there it moves with the component or bone. **Snap to Target**: at the component or bone itself, without them. |
| Stop When Attached to Destroyed | Bool | Off (default): when the component or its actor is destroyed, the sound plays on where that was, a looping one until something stops it. On: it stops with them. |
| Volume | Float | Level from 0 to 1, multiplied with the Audio asset's own volume. Defaults to 1, and other values are clamped. |
| Pitch Multiplier | Float | Multiplies the Audio asset's pitch, from 0.25 to 4. Defaults to 1. |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |
| Handle | SoundHandle |

## Notes

- The sound has a place only when its Audio asset uses a [Sound Attenuation](../../assets/sound-attenuation.md) asset. Without one it plays at the same level everywhere. For a sound that must never have a place, such as a menu's, use [Play Sound 2D](play-sound-2d.md).
- For an explosion, play the sound on the actor and destroy the actor right after: with **Stop When Attached to Destroyed** off, the whole sound is heard where the actor was. Turn it on for a sound that belongs to what it is on, such as an engine's hum.
- A Sound Attenuation **Cone** is aimed along the forward (+Z) axis of the component or bone, turned by **Rotation**.
- A **Bone** that the actor's model does not have, or not yet because the model is still loading, leaves the sound at the actor.
- The sound belongs to the actor it is attached to. A [game pause](set-game-paused.md) holds it unless that actor has **Tick on Pause**, and [Change Scene](../../audio/index.md#when-the-scene-changes) stops it when that actor leaves, whatever **Stop When Attached to Destroyed** says.
- On an actor in a [Scene Layer](../../scenes/scene-layers.md) the sound plays at the actor, without **Bone**, **Location** and **Rotation**.
- From a graph with no actor, such as the Game Instance's, connect **Attach to Component**. Otherwise the sound has no place, and a warning in the console says so.
- It plays nothing when what it is attached to is already destroyed.
- Whether the sound loops follows the Audio asset's **Loop** setting.
- Sound starts only after the player has clicked or tapped the game view, or pressed a key. See [When sound starts](../../audio/index.md#when-sound-starts).
- Keep **Handle** to [stop](stop-sound.md), [pause](pause-sound.md), [fade](fade-out-sound.md) or change the sound's [volume](set-sound-volume.md) or [pitch](set-sound-pitch.md) later.
