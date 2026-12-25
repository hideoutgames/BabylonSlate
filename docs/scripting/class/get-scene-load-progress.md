---
node: sceneStreaming.getSceneLoadProgress
---

# Get Scene Load Progress

Returns how far a streamed Scene has loaded, from 0 to 1.

## Inputs

| Pin | Type |
| --- | --- |
| Target | SceneStreamingActor Reference |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Float |

## Notes

- 0 when the Scene is unloaded, and 1 only when it is fully loaded. It never goes back during a load.
- 0 to 0.4 covers the Scene's files, 0.4 to 0.5 its actors, and 0.5 to 1 its models, textures and shaders, as in [**Get Scene Loading Progress**](get-scene-loading-progress.md).
