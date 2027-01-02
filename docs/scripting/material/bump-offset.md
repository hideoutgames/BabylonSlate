---
node: texture.bumpOffset
---

# Bump Offset

Shifts UV coordinates by a height and the angle you look from, so a flat surface seems to have depth.

## Inputs

| Pin | Type | Default | Description |
| --- | --- | --- | --- |
| UV | Vector2 |  | The UV to shift; the mesh UV when unconnected. |
| Height | Float | 0.5 | How high the surface is here, from 0 (lowest) to 1 (highest), such as one channel of a height map. |
| Height Ratio | Float | 0.05 | How deep the effect is, as a share of the texture's width. 0.02 to 0.1 suits most surfaces. |
| Reference Plane | Float | 0.5 | The height that stays where the mesh is. At 0 everything stands out, at 1 everything sinks in, at 0.5 half of each. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| UV | Vector2 | The shifted UV, for the textures of the surface. |

## Use it

1. Read the height map with a [**Texture Sample**](texture-sample.md) set to Data (Linear), and connect one of its channels to **Height**.
2. Connect **UV** of Bump Offset to the **UV** of the color, normal and roughness textures.
3. Raise **Height Ratio** until the bricks or stones look deep enough, and lower it when the texture starts to swim.

If the textures tile, connect the same tiled UV to the height map and to the **UV** input here.

## Notes

- The shift is UV + view across the surface × Height Ratio × (Height - Reference Plane), in tangent space. High parts move more than low ones as the camera moves.
- The mesh stays flat: its outline does not change, and high parts do not hide or shade low ones. Use [**Normal Map**](normal-map.md) with it for the light.
- It is the same from every distance. Looking straight at the surface, nothing shifts.
- Follows the mesh's stored tangents where it has them, otherwise its UVs.
- Fragment stage only, so it cannot feed **World Position Offset**.
- Only in Surface, Landscape and Decal materials.
