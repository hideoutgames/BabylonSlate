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
- 0 to 0.7 covers the files of the asset and its dependencies, read from storage or downloaded, and the rest prepares them: textures, Materials and Models.
- For a Scene this covers its files only. Changing to it then makes its actors and shaders, which [**Get Scene Loading Progress**](get-scene-loading-progress.md) shows.
- A released or unknown handle reads 0.
