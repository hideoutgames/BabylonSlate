---
node: attributes.set
---

# Set Material Attributes

Changes single values of a surface that comes on one wire, and passes the others on as they are.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Material Attributes | Material Attributes | The surface to change. Unconnected, it starts from the material's defaults. |
| Base Color | Vector3 | Blank keeps what comes in. |
| Metallic | Float | Blank keeps what comes in. |
| Specular | Float | Blank keeps what comes in. |
| Roughness | Float | Blank keeps what comes in. |
| Environment Influence | Float | Blank keeps what comes in. |
| Ambient Occlusion | Float | Blank keeps what comes in. |
| Normal | Vector3 | Blank keeps what comes in. |
| Emissive | Vector3 | Blank keeps what comes in. |
| Opacity | Float | Blank keeps what comes in. |
| Alpha Clip | Float | Blank keeps what comes in. |
| World Position Offset | Vector3 | Blank keeps what comes in. |

## Outputs

| Pin | Type |
| --- | --- |
| Material Attributes | Material Attributes |

## Notes

- An input counts as set when it is connected or has a value typed in, 0 included. **Reset** in the **Inspector** blanks it again.
- What a set value replaces is not in the shader and costs nothing.
