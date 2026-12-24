---
node: material.setVector3Parameter
---

# Set Material Vector3 Parameter

Sets a named Vector3 parameter on a Material Object.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Exec | Exec |  |
| Target | MaterialObject Reference |  |
| Name | String | The parameter name, as authored in the Material. In a Class whose mesh components have Materials, pick it from their parameters of this type. |
| Value | Vector3 |  |

## Outputs

| Pin | Type |
| --- | --- |
| Then | Exec |

## Notes

- Only this Material Object changes; the Material asset and other meshes that use it keep their values.
- Nothing happens if the name is empty or unknown, the parameter is not a Vector3, or a component of the value is not a finite number.
- Get the Material Object of a mesh with **Get Material Object** on its Mesh component. It becomes invalid when the mesh gets a different material, so get it again afterwards.
