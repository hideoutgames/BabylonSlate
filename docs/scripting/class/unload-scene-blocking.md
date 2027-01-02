---
node: sceneStreaming.unloadSceneBlocking
---

# Unload Scene (Blocking)

Unloads a Scene Streaming Actor's Scene and waits until it is gone, pausing the game.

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

- Game simulation is paused until the Scene is unloaded, then **Then** runs.
- When nothing is loaded, **Then** runs at once.
- If the unload fails, an error is logged and the graph stops at this node without running **Then**.
- Latent: the nodes after it run once the Scene has unloaded.
- With [**Auto Load**](../../scenes/streaming.md#load-by-itself) on, the Scene loads again only once the player has been out of reach.
