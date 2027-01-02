---
node: attributes.make
---

# Make Material Attributes

Builds a whole surface, such as its color, roughness and normal, and gives it on one wire.

With one wire for a surface, a [Material Function](../../assets/material-function.md) can return a finished material, and [**Blend Material Attributes**](blend-material-attributes.md) can mix two.

## Inputs

| Pin | Type | Default |
| --- | --- | --- |
| Base Color | Vector3 | (0.8, 0.8, 0.8) |
| Metallic | Float | 0 |
| Specular | Float | 0.5 |
| Roughness | Float | 0.5 |
| Environment Influence | Float | 1 |
| Ambient Occlusion | Float | 1 |
| Normal | Vector3 |  |
| Emissive | Vector3 | (0, 0, 0) |
| Opacity | Float | 1 |
| Alpha Clip | Float |  |
| World Position Offset | Vector3 | (0, 0, 0) |

## Outputs

| Pin | Type |
| --- | --- |
| Material Attributes | Material Attributes |

## Use it

1. Click an empty spot of the graph and turn on **Use Material Attributes** in the **Inspector**. What was connected to [**Material Output**](material-output.md) moves to a new Make Material Attributes, so the material looks the same.
2. Put other Material Attributes nodes between the two, or connect the output of a function that returns Material Attributes.

## Notes

- The inputs are those of Material Output and mean the same. One that you leave alone keeps the material's own default.
- The wire costs nothing by itself. The shader is the one you would get with every input wired to Material Output, and nothing that is not used in the end is in it.
- **Static Switch**, **Static Switch Parameter** and **Quality Switch** can choose between two surfaces on such wires. A [Named Reroute](../../assets/material.md#named-reroutes) can carry one.
- It works in Surface, Landscape, Decal and User Interface materials. A decal reads the channels that [**Decal Output**](decal-output.md) has. [**User Interface Output**](user-interface-output.md) takes no such wire: put a [**Break Material Attributes**](break-material-attributes.md) before it.
