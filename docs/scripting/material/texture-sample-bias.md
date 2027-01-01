---
node: texture.sampleBias
---

# Texture Sample Bias

Samples a texture at a sharper or blurrier mip level than the GPU would pick.

In Unreal Engine this is a Texture Sample with **Mip Value Mode** set to **MipBias**.

## Inputs

| Pin | Type | Default | Description |
| --- | --- | --- | --- |
| Texture | Texture |  | Connect a [**Texture Parameter**](texture-parameter.md) or another node's Texture output. Leave it unconnected to use the texture picked in the **Inspector**. |
| UV | Vector2 |  | Where to sample. When unconnected, uses the mesh UV, the particle UV or [**Screen UV**](screen-uv.md), depending on the material's domain. |
| Mip Bias | Float | 0 | Added to the mip level the GPU picks. 1 is one level blurrier, -1 one level sharper. |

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
| Color Space | Color (sRGB) converts the texture to linear. Data (Linear) leaves the values unchanged. |
| Texture | The texture asset to sample when the Texture pin is unconnected. |

## Notes

- Use a value above 0 for a soft look, such as frosted glass or a texture that blurs with wetness, and one below 0 for a texture that looks too soft at a slant.
- Below -1 a texture shimmers as it moves, and costs more to read.
- It changes nothing on a texture without mipmaps. A texture seen from so near that its pixels are larger than the screen's needs a larger bias before it blurs.
- The quality level can add a bias of its own to every texture sample. Both are added.
- To choose the level itself, use [**Texture Sample LOD**](texture-sample-lod.md).
- Fragment stage only, so it cannot feed **World Position Offset**.
- Color textures are read as sRGB and converted to linear by default. Set Color Space to Data (Linear) for masks.
