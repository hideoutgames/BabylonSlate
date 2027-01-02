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

- It sets a [**Texture Parameter**](../material/texture-parameter.md) or a [**Cube Texture Parameter**](../material/cube-texture-parameter.md), which takes cube Textures only. A Texture of the other kind is refused with a script error: the graph ends there, and the parameter keeps the Texture it has.
- Waits until the Texture is ready before applying it. An empty **Value** clears the parameter.
- Setting the same parameter of the same Material Object again while it waits replaces it: the new Texture counts. **Then** still runs, in the next frame and without waiting for the Texture.
- When the Material Object goes away while it waits, nothing is set and **Then** still runs: once the Texture has loaded when the mesh got another Material, and in the next frame when the mesh was destroyed and the graph belongs to another object.
- When the Texture cannot be loaded, an error names it and the graph ends there: **Then** does not run, and the parameter keeps its value.
- Only this Material Object changes; the Material asset and other meshes that use it keep their values.
- Latent: the node finishes later without pausing the rest of the game.
