---
node: flow.event.sceneFinishLoading
---

# Event On Scene Finish Loading

Runs each time a scene has finished loading.

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Out | Exec |  |
| Scene Name | String | The display name of the scene that finished loading. |

## Notes

- The Scene's actors are in the game and have begun play. While the Scene loads, nodes such as [**Get All Actors of Class**](get-all-actors-of-class.md) do not find them.
- Runs for every scene change, not only the first. Use [**Event On First Scene Loaded**](event-on-first-scene-loaded.md) for startup work.
- Only in Game Instance and Game Subsystem classes.
