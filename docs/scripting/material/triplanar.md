---
node: texture.triplanar
---

# Triplanar

Samples a texture along the three world axes and blends the results by the surface normal, so a mesh needs no UVs and shows no stretching.

## Inputs

| Pin | Type | Default | Description |
| --- | --- | --- | --- |
| Texture | Texture |  | Connect a [**Texture Parameter**](texture-parameter.md) or another node's Texture output. Required: unlike [**Texture Sample**](texture-sample.md), Triplanar has no texture of its own to pick. |
| Scale | Float | 0.01 | How many times the texture repeats per world unit (centimetre): 0.01 repeats it once a metre. See [Units and Scale](../../start/units.md). |
| Sharpness | Float | 1 | How quickly one projection gives way to the next. Higher values make the seams narrower. |

## Outputs

| Pin | Type |
| --- | --- |
| RGBA | Vector4 |
| RGB | Vector3 |
| A | Float |

## Settings

| Setting | Description |
| --- | --- |
| Color Space | Color (sRGB) converts the texture to linear light before its pixels are blended. Data (Linear) leaves the values unchanged. |

## Notes

- The texture is placed by world position, so it stays put when the mesh moves and lines up across neighbouring meshes.
- Seen from outside, the texture is upright and the right way round on walls. On floors and ceilings its top points to +Z.
- Costs three texture samples.
- Only in Surface, Landscape and Decal materials, in the fragment stage.
