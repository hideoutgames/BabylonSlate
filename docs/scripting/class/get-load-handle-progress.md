---
node: assets.getHandleProgress
---

# Get Load Handle Progress

Returns how much of a load has finished, from 0 to 1.

## Inputs

| Pin | Type |
| --- | --- |
| Handle | String |

## Outputs

| Pin | Type |
| --- | --- |
| Progress | Float |

## Notes

- Progress never goes down, and reaches 1 only when the handle is Loaded.
- 0 to 0.7 covers the files of the asset and its dependencies, read from storage or downloaded. The rest prepares them: textures, Materials and Models, then the shaders they need under the current Scene's lights.
- For a Scene, this gets its assets ready. Changing to it then makes its actors, and the shaders its own lights need, which [**Get Scene Loading Progress**](get-scene-loading-progress.md) shows.
- A released or unknown handle reads 0.
