---
node: flow.event.sceneStartLoading
---

# Event On Scene Start Loading

Runs when the game begins loading a scene.

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Out | Exec |  |
| Scene Name | String | The display name of the scene being loaded. |

## Notes

- Pair it with [**Get Scene Loading Progress**](get-scene-loading-progress.md) to drive a loading screen.
- With [**Change Scene**](change-scene.md), it runs once the new Scene's files are loaded and the current Scene has been removed. To cover the files too, create the loading screen before you run Change Scene.
- Only in Game Instance and Game Subsystem classes.
