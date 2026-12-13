---
node: input.screenUv
---

# Screen UV

Returns where the current pixel sits on the screen, from 0 to 1 on each axis.

## Outputs

| Pin | Type |
| --- | --- |
| UV | Vector2 |

## Notes

- (0, 0) is the top left of the screen and (1, 1) the bottom right, so V grows downward as on every surface ([UV coordinates](../../start/units.md#uv-coordinates)).
- Wired into the UV of [**Scene Color**](scene-color.md), it reads the pixel at that place on screen.
- In every material domain, in the fragment stage.
