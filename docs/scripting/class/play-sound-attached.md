---
node: audio.playAttached
---

# Play Sound Attached

Plays an Audio asset on a component or an actor, and keeps the sound there as it moves.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Sound | Audio Asset | With none chosen or connected, the node plays nothing and **Handle** names no sound; **Compiler Results** shows a warning. |
| Attach to Component | ActorComponent Reference | The component the sound follows. With nothing connected, or None, it follows the root of the actor running the graph. |
| Location | Vector3 | Where the sound is, read as **Location Type** says. |
| Location Type | AttachLocationType | **Keep Relative Offset** (default): **Location** is an offset from the component, in its own axes and scaled with it. **Keep World Position**: **Location** is a point in the world, where the sound starts, and from there it moves with the component. **Snap to Target**: at the component itself, without **Location**. |
| Stop When Attached to Destroyed | Bool | On (default): the sound stops when the component or its actor is destroyed. Off: it plays on where that was, a looping one until something stops it. |
| Volume | Float | Level from 0 to 1, multiplied with the Audio asset's own volume. Defaults to 1, and other values are clamped. |
| Pitch Multiplier | Float | Multiplies the Audio asset's pitch, from 0.25 to 4. Defaults to 1. |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |
| Handle | SoundHandle |

## Notes

- The sound has a place only when its Audio asset uses a [Sound Attenuation](../../assets/sound-attenuation.md) asset. Without one it plays at the same level everywhere. For a sound that must never have a place, such as a menu's, use [Play Sound 2D](play-sound-2d.md).
- A Sound Attenuation **Cone** is aimed along the component's forward (+Z) axis.
- The sound belongs to the actor it is attached to. A [game pause](set-game-paused.md) holds it unless that actor has **Tick on Pause**, and [Change Scene](../../audio/index.md#when-the-scene-changes) stops it when that actor leaves, whatever **Stop When Attached to Destroyed** says.
- On an actor in a [Scene Layer](../../scenes/scene-layers.md) the sound plays at the actor, without **Location**.
- From a graph with no actor, such as the Game Instance's, connect **Attach to Component**. Otherwise the sound has no place, and a warning in the console says so.
- It plays nothing when what it is attached to is already destroyed.
- Whether the sound loops follows the Audio asset's **Loop** setting.
- Sound starts only after the player has clicked or tapped the game view, or pressed a key. See [When sound starts](../../audio/index.md#when-sound-starts).
- Keep **Handle** to [stop](stop-sound.md), [pause](pause-sound.md), [fade](fade-out-sound.md) or change the sound's [volume](set-sound-volume.md) or [pitch](set-sound-pitch.md) later.
