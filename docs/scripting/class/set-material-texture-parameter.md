---
node: material.setTextureParameter
---

# Set Material Texture Parameter

Sets a named Texture parameter on a Material Object, loading the Texture first.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Exec | Exec |  |
| Target | MaterialObject Reference |  |
| Name | String | The parameter name, as authored in the Material. In a Class whose mesh components have Materials, pick it from their parameters of this type. |
| Value | Texture Asset |  |

## Outputs

| Pin | Type |
| --- | --- |
| Then | Exec |

## Notes

- It sets a [**Texture Parameter**](../material/texture-parameter.md) or a [**Cube Texture Parameter**](../material/cube-texture-parameter.md), which takes cube Textures only.
- Waits until the Texture is ready before applying it. An empty **Value** clears the parameter.
- Only this Material Object changes; the Material asset and other meshes that use it keep their values.
- Latent: the node finishes later without pausing the rest of the game.
