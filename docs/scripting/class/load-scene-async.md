---
node: sceneStreaming.loadSceneAsync
---

# Load Scene (Async)

Starts loading a Scene Streaming Actor's Scene while the game keeps running.

## Inputs

| Pin | Type |
| --- | --- |
| Exec | Exec |
| Target | SceneStreamingActor Reference |

## Outputs

| Pin | Type |
| --- | --- |
| Then | Exec |

## Notes

- **Then** runs straight away; follow the load with [**Get Scene State**](get-scene-state.md), [**Get Scene Load Progress**](get-scene-load-progress.md) or [**Is Scene Loaded**](is-scene-loaded.md).
- While the Scene loads, its actors are not in the game yet: they are not drawn, their events do not run and nodes such as [**Get All Actors of Class**](get-all-actors-of-class.md) do not find them. Once it has loaded they all appear together and their **Event Begin Play** runs.
- A Scene that is already loading or loaded is not loaded again. While it still unloads, the load fails with an error: wait until [**Get Scene State**](get-scene-state.md) reads Unloaded, or unload with [**Unload Scene (Blocking)**](unload-scene-blocking.md).
- A load that fails logs an error and the graph continues.
- The streamed Scene must use the same Physics World as the Scene that loads it.
- With [**Auto Load**](../../scenes/streaming.md#load-by-itself) on, the Scene then stays loaded until a script unloads it. If Auto Load is unloading it at that moment, the load follows the unload.
