---
node: texture.sampleDerivatives
---

# Texture Sample Derivatives

Samples a texture at the mip level that fits the steps you give, instead of those the GPU measures on UV.

In Unreal Engine this is a Texture Sample with **Mip Value Mode** set to **Derivative**.

Use it where UV jumps from one pixel to the next: a tile cut out of an atlas, a UV that is different in each cell, or a parallax effect. The GPU takes such a jump for a far distance, reads the blurriest level there and draws a thin line along it.

## Inputs

| Pin | Type | Default | Description |
| --- | --- | --- | --- |
| Texture | Texture |  | Connect a [**Texture Parameter**](texture-parameter.md) or another node's Texture output. Leave it unconnected to use the texture picked in the **Inspector**. |
| UV | Vector2 |  | Where to sample. When unconnected, uses the mesh UV, the particle UV or [**Screen UV**](screen-uv.md), depending on the material's domain. |
| DDX(UV) | Vector2 |  | How much UV changes from one pixel to the next across the screen. Required. |
| DDY(UV) | Vector2 |  | How much UV changes from one pixel to the next down or up the screen. Required. |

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

- To remove the lines between tiles, take the UV before [**Fraction**](fraction.md) or whatever makes it jump, connect it to [**DDX**](ddx.md) and [**DDY**](ddy.md), and connect those to this node. Connect the UV after the jump to UV.
- With DDX and DDY of the same UV it gives what [**Texture Sample**](texture-sample.md) does, and costs a little more.
- Multiply both steps by 2 for one level blurrier, or by 0.5 for one level sharper. With steps of 0 it reads the full-resolution image.
- The quality level can add a bias of its own to every texture sample. It applies here as well.
- It can feed **World Position Offset**, where it reads the texture once for each vertex. DDX and DDY work only in the fragment stage, so type in or calculate the steps there.
- Color textures are read as sRGB and converted to linear by default. Set Color Space to Data (Linear) for masks.
