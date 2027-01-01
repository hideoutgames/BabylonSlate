---
node: texture.sample
---

# Texture Sample

Samples a texture at UV and returns its color, its separate channels and the texture itself.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Texture | Texture | Connect a [**Texture Parameter**](texture-parameter.md) or another node's Texture output. Leave it unconnected to use the texture picked in the **Inspector**. |
| UV | Vector2 | Where to sample. When unconnected, uses the mesh UV, the particle UV or [**Screen UV**](screen-uv.md), depending on the material's domain. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| RGBA | Vector4 |  |
| RGB | Vector3 |  |
| R | Float |  |
| G | Float |  |
| B | Float |  |
| A | Float |  |
| Texture | Texture | The texture this node samples, for passing on to other nodes such as another **Texture Sample** or [**Custom GLSL**](custom-glsl.md). |

## Settings

| Setting | Description |
| --- | --- |
| Color Space | Color (sRGB) converts the texture to linear light before its pixels are blended. Data (Linear) leaves the values unchanged. |
| Filter | Linear blends neighbouring texels and uses mipmaps, unless the Texture's **Mipmaps** is **Off**. Nearest draws each texel as a hard-edged square, for pixel art. It uses no mipmaps unless the Texture's **Mipmaps** is **On**, and except while the world draws as [Pixel Art](../../graphics/pixel-art.md#textures), which gives it hard-edged ones for distant surfaces. |
| Texture | The texture asset to sample when the Texture pin is unconnected. |

## Notes

- It can feed **World Position Offset**, to move vertices by a texture. It reads the full-resolution image there, once for each vertex, so the mesh needs enough vertices to show the shape. Set Color Space to Data (Linear) for a height map.
- Color textures are read as sRGB and converted to linear by default. Set Color Space to Data (Linear) for normal maps and masks.
- A Texture that is read both as Color and as Data takes its memory twice, unless every sample of it is Nearest without mipmaps. Pack masks together in an image of their own, rather than reading them from a picture.
- Filter applies to the texture picked here. A texture from a connected **Texture Parameter** is sampled Linear.
- With **Nearest Texture Filtering** on (**Project Settings > Game > 2D**, with **Pixel-Perfect Mode**), every texture is sampled Nearest, whatever its Filter.
- To read a sharper or blurrier mip level, use [**Texture Sample Bias**](texture-sample-bias.md). Where UV jumps and a thin line shows, use [**Texture Sample Derivatives**](texture-sample-derivatives.md).
- UVs outside 0 to 1 follow the Texture's **Wrap U** and **Wrap V**, which are [settings of the Texture](../../assets/texture.md#settings), as is **Mipmaps**. They also apply to a texture from a connected **Texture Parameter**.
- A Texture with [Smooth Filtering](../../assets/texture.md#settings) on is always sampled Linear, whatever this Filter or the project asks for.
- An imported model whose file asks for nearest filtering gets Nearest samples, and its images import with the **Pixel Art** [Texture](../../assets/texture.md) usage. If such a model shows lines that should be smooth, turn on **Smooth Filtering** in the Texture's **Inspector**.
