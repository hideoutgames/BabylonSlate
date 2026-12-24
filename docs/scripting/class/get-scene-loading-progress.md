---
node: gameInstance.getSceneLoadingProgress
---

# Get Scene Loading Progress

Returns how far the main Scene has loaded, from 0 to 1.

## Outputs

| Pin | Type |
| --- | --- |
| Progress | Float |

## Notes

- Use it to drive a loading bar while the Scene changes. It starts at 0 when [**Change Scene**](change-scene.md) runs, never goes back during a load, and is 1 only once the Scene has loaded.
- Each part of the range covers one part of the load:

  | Progress | What loads |
  | --- | --- |
  | 0 to 0.4 | The Scene's files, read from storage or downloaded, then prepared. |
  | 0.4 to 0.5 | Its actors. |
  | 0.5 to 1 | Its models, textures and shaders, then its first frame. |

- The parts do not take the same time. A Scene whose files are already loaded, such as the one the game starts with or one Change Scene preloads, passes the first part at once.
- If a Scene's files cannot be loaded, the change does not happen: an error is logged, the current Scene goes on, and the progress is 1 again, with no [**Event On Scene Finish Loading**](event-on-scene-finish-loading.md). To remove a loading screen in that case too, check for a progress of 1 on **Event Tick**.
- Changing to another Scene while one loads starts again from 0.
- Only in Game Instance and Game Subsystem graphs.
