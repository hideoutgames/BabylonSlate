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
- If the load fails, an error is logged and the graph stops at this node without running **Then**.
- Latent: the nodes after it run once the Scene has loaded.
