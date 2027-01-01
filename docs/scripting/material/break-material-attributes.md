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

- A value that nobody set is what the material draws without one: 0.5 for Roughness, the normal that **Default Normals** chooses, and for Alpha Clip the **Opacity**.
- In a User Interface material, connect **Base Color** and **Opacity** to the [**User Interface Output**](user-interface-output.md).
- To change one value and keep the rest, take it from here, work on it, and give it to [**Set Material Attributes**](set-material-attributes.md).
