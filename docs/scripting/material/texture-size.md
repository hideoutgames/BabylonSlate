---
node: texture.size
---

# Texture Size

Returns how many pixels wide and high a texture is, and how far apart its pixels are in UV. This is the Texture Property node of Unreal Engine.

## Inputs

| Pin | Type | Default | Description |
| --- | --- | --- | --- |
| Texture | Texture |  | Connect a [**Texture Parameter**](texture-parameter.md) or the Texture output of a [**Texture Sample**](texture-sample.md). Required. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Size | Vector2 | The width and height in pixels. |
| Texel Size | Vector2 | 1 / Size: the step in UV from one pixel to the next. |

## Notes

- Add Texel Size times (1, 0) to a UV to read the pixel to the right, and times (0, 1) for the one below: the start of a blur, an outline or an edge filter.
- To draw a smooth texture in hard pixels, connect (floor(UV × Size) + 0.5) × Texel Size to the UV of a **Texture Sample**.
- The size is the texture's in the game, after its **Downsample** and the project's size limit. **Editor Texture LOD** does not change it, so the editor and the game agree. A texture that is not compressed ships at the size of its image, and gives that.
- It follows the texture: a Material Instance or a script that sets another one gets that one's size, and a Render Target Texture gives the size it has now.
- A Texture Parameter without a texture gives 1 by 1.
- It takes no texture sample. The texture is loaded even if nothing else in the material reads it.
- It works in every kind of material, also for **World Position Offset**.
