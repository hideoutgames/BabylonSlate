---
node: sceneStreaming.clearPersistentState
---

# Clear Persistent State

Forgets what Persistent State keeps for a Scene Streaming Actor, so its Scene starts fresh the next time it loads.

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

- Use it to reset a room, such as when the player starts a dungeon again.
- A Scene that is loaded now stays as it is, and is kept again when it unloads. To reset it at once, unload it, clear it, and load it again.
- The Scenes that the kept one streams in itself are forgotten as well.
- When nothing is kept, it does nothing. See [Keep a scene as it was](../../scenes/streaming.md#keep-a-scene-as-it-was).
