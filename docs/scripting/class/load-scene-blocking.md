---
node: sceneStreaming.loadSceneBlocking
---

# Load Scene (Blocking)

Loads a Scene Streaming Actor's Scene and waits until it is ready, pausing the game.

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

- Game simulation is paused until the Scene is fully ready, then **Then** runs. The Scene's actors are in the game by then, and their **Event Begin Play** has run.
- A Scene that is already loading or loaded is not loaded again: the node waits for the load under way, or goes on at once. While it still unloads, the load fails with an error: wait until [**Get Scene State**](get-scene-state.md) reads Unloaded, or unload with [**Unload Scene (Blocking)**](unload-scene-blocking.md).
- If the load fails, an error is logged and the graph stops at this node without running **Then**.
- Latent: the nodes after it run once the Scene has loaded.
- With [**Auto Load**](../../scenes/streaming.md#load-by-itself) on, the Scene then stays loaded until a script unloads it. If Auto Load is unloading it at that moment, the load follows the unload.
