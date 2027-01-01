---
node: texture.sampleCube
---

# Cube Texture Sample

Samples a cube Texture, a picture of all directions around a point, in the direction you give. In Unreal Engine this is a Texture Sample with a cube texture.

Use it for a reflection of a place that is not there, a view through a fake window, a planet's sky or a tint by the direction a surface faces.

## Inputs

| Pin | Type | Default | Description |
| --- | --- | --- | --- |
| Direction | Vector3 |  | World-space direction to sample, of any length. Required. |
| LOD | Float |  | Mip level to sample; 0 is the sharpest. When unconnected and blank, the GPU picks the level. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| RGBA | Vector4 |  |
| RGB | Vector3 |  |
| R | Float |  |
| G | Float |  |
| B | Float |  |
| A | Float |  |

## Settings

| Setting | Description |
| --- | --- |
| Texture | The cube Texture to sample. Only cube Textures are offered: an imported `.env` or `.dds` cube, or a `.hdr` panorama, which becomes one. |

## Notes

- For a reflection, connect [**Reflection Vector**](reflection-vector.md) to Direction. To show what lies in the direction a surface faces, connect [**World Normal**](world-normal.md).
- The color is linear light and can be far above 1, as the imported picture is.
- The higher mip levels of an imported cube hold what a rougher and rougher surface would mirror. So LOD also blurs a reflection, and the last level is close to one color.
- A direction reads the same place as it does in [**Environment Sample**](environment-sample.md), which samples the scene's own environment instead of a Texture you pick. Turning the scene's environment does not turn this one.
- A cube Texture cannot be set through a [**Texture Parameter**](texture-parameter.md), so Material Instances and scripts cannot exchange it.
- It can feed **World Position Offset**, where it reads the texture once for each vertex, at level 0 unless LOD is given.
- It works in every kind of material. See [Importing](../../editor/importing.md#environment-cubes) for how to get a cube Texture.
