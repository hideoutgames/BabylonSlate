---
node: flow.event.sceneExit
---

# Event On Scene Exit

Runs when the current scene is removed, for a scene change or when Play ends.

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Out | Exec |  |
| Scene Name | String | The display name of the scene that is exiting. |

## Notes

- Runs after the scene's Scene Subsystems have ended and the scene has been taken down, but before its actors run [Event On Actor Destroyed](event-on-actor-destroyed.md), which follows it.
- Only in Game Instance and Game Subsystem classes.
