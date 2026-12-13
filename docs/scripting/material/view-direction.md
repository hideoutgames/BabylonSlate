---
node: input.viewDirection
---

# View Direction

Returns the direction from the surface point toward the camera, scaled to a length of 1.

## Outputs

| Pin | Type |
| --- | --- |
| Direction | Vector3 |

## Notes

- Measured at each pixel. With an orthographic camera, such as the 2D viewport's or a 2D camera's, it is the same everywhere: the direction opposite the one the camera looks in. Lighting uses the same direction for reflections and highlights.
- Only in Surface, Landscape and Decal materials.
