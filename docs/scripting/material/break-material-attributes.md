---
node: attributes.break
---

# Break Material Attributes

Takes a surface on one wire apart into its color, roughness, normal and other values.

In Unreal Engine, Get Material Attributes does the same.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Material Attributes | Material Attributes | Required. |

## Outputs

| Pin | Type |
| --- | --- |
| Base Color | Vector3 |
| Metallic | Float |
| Specular | Float |
| Roughness | Float |
| Environment Influence | Float |
| Ambient Occlusion | Float |
| Normal | Vector3 |
| Emissive | Vector3 |
| Opacity | Float |
| Alpha Clip | Float |
| World Position Offset | Vector3 |

## Notes

- A value that nobody set is the material's default, such as 0.5 for Roughness. Normal is the mesh's own normal then, and Alpha Clip is 1.
- To change one value and keep the rest, take it from here, work on it, and give it to [**Set Material Attributes**](set-material-attributes.md).
