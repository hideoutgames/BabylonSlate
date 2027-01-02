---
component: SceneStreamingComponent
---

# Scene Streaming

Marks where another Scene loads into the running game, so you can stream parts of a level in and out.

## Add it

Choose **Place Actors > Gameplay > Scene Streaming**. It is not in the **Add Component** menu.

The new actor holds a Scene Streaming component and a 3D Text label that shows the target Scene's name. The label appears only in the editor.

## Settings

| Setting | Description |
| --- | --- |
| Target Scene | The Scene to stream. Pick a Scene asset. |
| Persistent State | Keeps the Scene as it was when it unloads, and restores that when it loads again. Default off: it starts fresh. Counts for **Auto Load** and for scripts alike. See [Keep a scene as it was](../scenes/streaming.md#keep-a-scene-as-it-was). |
| Auto Load | Loads the Scene while the player is near its bounds or a Portal that leads into it, or sees such a Portal at least about a ten-thousandth of the picture large, and unloads it after. Default off. See [Load by itself](../scenes/streaming.md#load-by-itself). |
| Bounds Center | The middle of the space the streamed Scene takes up, in centimetres from its origin. Default 0, 0, 0. |
| Bounds Size | The size of that space, in centimetres. The Transform and the actor's scale apply to it. Default 1000, 1000, 1000. |
| Load Distance | How near the bounds, or a Portal that leads into them, the player is when the Scene loads, in centimetres. Default 2000. |
| Unload Distance | How far from the bounds and such Portals a loaded Scene is kept, in centimetres. Less than Load Distance counts as that. Default 3000. |
| Unload Delay | Seconds of game time the Scene stays once the player is farther than that. Default 10. |
| Transform | Position, rotation and scale of the streamed Scene's origin, relative to the actor. |

The bounds and distances show only with **Auto Load** on, and the viewport then draws the bounds of the selected actor.

Choosing a **Target Scene** fits the bounds to its content, until you change them yourself. **Fit Bounds to Target Scene** fits them again, over your own values too. Skies, open water, lights, Scenes that it streams in itself and what only scripts create don't count. The bounds don't follow later changes to the Target Scene.

## Notes

- World scenes only.
- One Scene Streaming per actor: only the first loads its Scene, and Compiler Results warns about a second one. Place another Scene Streaming actor for another Scene.
- Without **Auto Load**, nothing loads by itself. Use [Load Scene (Async)](../scripting/class/load-scene-async.md) or [Load Scene (Blocking)](../scripting/class/load-scene-blocking.md) with the streaming actor as the target, and the matching unload nodes to remove it.
- The streamed Scene must use the same Physics World (3D or 2D) as the Scene that loads it.
- The editor never shows the streamed Scene's actors. They appear only in Play.
- Renaming the target Scene updates the label. Deleting it sets **Target Scene** to None, and the label shows **Unassigned Scene**.
- Scripts can read and set every setting but the Transform. A new **Target Scene** counts from the next load. A Scene that is loading or loaded stays: unload it with [Unload Scene (Async)](../scripting/class/unload-scene-async.md) or [Unload Scene (Blocking)](../scripting/class/unload-scene-blocking.md) first, then load again to stream the new one.

## Related

- [Scene streaming](../scenes/streaming.md)
- [Is Scene Loaded](../scripting/class/is-scene-loaded.md)
- [Get Scene State](../scripting/class/get-scene-state.md)
