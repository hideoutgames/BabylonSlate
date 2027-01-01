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

- Waits until the Texture is ready before applying it. An empty **Value** clears the parameter.
- Setting the same parameter of the same Material Object again while it waits replaces it: the new Texture counts. **Then** still runs, in the next frame and without waiting for the Texture.
- **Then** also runs in the next frame when the Material Object goes away while it waits, for example because the mesh gets another Material or is destroyed, and the graph belongs to another object.
- Only this Material Object changes; the Material asset and other meshes that use it keep their values.
- Latent: the node finishes later without pausing the rest of the game.
