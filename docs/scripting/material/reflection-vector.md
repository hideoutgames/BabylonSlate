---
node: input.reflectionVector
---

# Reflection Vector

Returns the direction the camera sees mirrored in the surface.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Normal | Vector3 | A world-space normal to mirror at. Unwired, the surface's own. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Direction | Vector3 | In world space, at length 1. |

## Notes

- Wire it into **Direction** of [**Environment Sample**](environment-sample.md) to show the surroundings in the surface, or of [**Cube Texture Sample**](cube-texture-sample.md) to show a picture of your own.
- Unwired, it does not include the **Normal** of the material's output: wire that normal in as well.
- Only in Surface, Landscape and Decal materials.
