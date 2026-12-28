---
node: texture.sampleLod
---

# Texture Sample LOD

Samples a texture at a chosen mip level instead of the level the GPU would pick.

## Inputs

| Pin | Type | Default | Description |
| --- | --- | --- | --- |
| Texture | Texture |  | Connect a [**Texture Parameter**](texture-parameter.md) or another node's Texture output. Leave it unconnected to use the texture picked in the **Inspector**. |
| UV | Vector2 |  | Where to sample. When unconnected, uses the mesh UV, the particle UV or [**Screen UV**](screen-uv.md), depending on the material's domain. |
| LOD | Float | 0 | Mip level to sample; 0 is the full-resolution image. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| RGBA | Vector4 |  |
| RGB | Vector3 |  |
| R | Float |  |
| G | Float |  |
| B | Float |  |
| A | Float |  |
| Texture | Texture | The texture this node samples, for passing on to other nodes. |

## Settings

| Setting | Description |
| --- | --- |
| Color Space | Color (sRGB) converts the texture to linear light before its pixels are blended. Data (Linear) leaves the values unchanged. |
| Texture | The texture asset to sample when the Texture pin is unconnected. |

## Notes

- It can feed **World Position Offset**, where it reads the texture once for each vertex.
- Needs texture LOD support on the device.
- Color textures are read as sRGB and converted to linear by default. Set Color Space to Data (Linear) for masks.
