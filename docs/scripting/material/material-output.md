---
node: output.surface
---

# Material Output

Receives the final surface settings of a material, such as color, roughness and opacity.

## Inputs

| Pin | Type | Default | Description |
| --- | --- | --- | --- |
| Base Color | Vector3 | (0.8, 0.8, 0.8) | Surface color before lighting. With the Unlit shading model it is the final color. |
| Metallic | Float | 0 | 0 is a non-metal and 1 is a metal. PBR shading model only. |
| Specular | Float | 0.5 | How much a non-metal reflects, from 0 to 1: the reflection head-on is 0.08 times Specular, so the default 0.5 reflects 4% and water about 0.25. Metals reflect their Base Color instead. PBR shading model only. |
| Roughness | Float | 0.5 | 0 is a mirror-smooth surface and 1 is fully rough. PBR shading model only. |
| Environment Influence | Float | 1 | Scales lighting from the environment, from 0 to 1; direct lights and Emissive are unaffected. |
| Ambient Occlusion | Float | 1 | How much of the light from all around reaches the surface, from 0 (none, deep in a crease) to 1. Connect an ambient occlusion map here. Not used by the Unlit shading model. |
| Normal | Vector3 |  | World-space normal used for lighting, such as the output of [**Normal Map**](normal-map.md). When unconnected, the material's Default Normals setting applies. |
| Emissive | Vector3 | (0, 0, 0) | Color the surface gives out, added on top of lighting. It lights other objects only with the Material's **Emit Light** on. |
| Opacity | Float | 1 | From 0 (invisible) to 1 (solid). Used by the Translucent, Additive and Multiply blend modes, and by Masked as its cut-out when **Alpha Clip** is unconnected. An Opaque surface ignores it, and a Masked surface is solid wherever it is not cut out. |
| Alpha Clip | Float |  | Used by the Masked blend mode: pixels where this value is below Alpha Cutoff are discarded. When unconnected, **Opacity** is used. |
| World Position Offset | Vector3 | (0, 0, 0) | Offset in world units (centimetres) added to each vertex position in world space. Only vertex-stage nodes can feed it. |

## Notes

- Every Surface and Landscape material needs exactly one.
- With **Use Material Attributes** on, it has one input in place of these, for a whole surface from [**Make Material Attributes**](make-material-attributes.md), a function or a blend of two.
- Shading Model, Blend Mode, Two Sided and Alpha Cutoff are set in the **Inspector** when no node is selected.
- An input the Blend Mode or Shading Model does not use shows a warning in **Compiler Results** when it is connected or holds a value other than its default: Opacity on an Opaque material (or on a Masked one whose Alpha Clip is set), Alpha Clip outside Masked, and Metallic, Specular, Roughness, Environment Influence and Ambient Occlusion on an Unlit material. A Surface material drawn on a Scene Layer still uses Opacity in every Blend Mode.
- **Ambient Occlusion** darkens the light that has no direction of its own: the scene's environment or sky, [Reflection Probes](../../components/reflection-probe.md) and a [fill light](../../components/hemispheric-fill-light.md), in PBR and CEL. Directional, point, spot and area lights and Emissive stay as they are, since shadows belong to them. In PBR a bright surface keeps some more light than the number says, as its walls light each other, and a smooth one keeps more of its reflection. In CEL it goes down in bands to the deepest shade, which **Shadow Strength** sets, and never to black.
- The project's own [Ambient Occlusion](../../graphics/post-processing.md) finds creases between objects on the screen and darkens the finished image by them. Where both apply, they multiply.
- A node that feeds World Position Offset and another input runs twice: for each vertex, and for each pixel. Only [**World Position**](world-position.md) keeps the vertex's value in both: the position before the offset.
- Displacement from World Position Offset does not enlarge the mesh bounds. Raise Bounds Padding (Local) if the mesh disappears near the screen edge.
