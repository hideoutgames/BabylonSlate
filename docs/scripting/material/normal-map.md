---
node: shading.normalMap
---

# Normal Map

Turns a normal map color into a world-space normal that follows the surface's shape.

## Inputs

| Pin | Type | Default | Description |
| --- | --- | --- | --- |
| Packed | Vector3 | (0.5, 0.5, 1) | The raw color of a normal map texture, such as the RGB output of [**Texture Sample**](texture-sample.md) set to Data (Linear). Unconnected, it is the flat normal, which leaves the surface as it is. |
| UV | Vector2 |  | The UV used to sample the normal map; the mesh UV when unconnected. |
| Strength | Float | 1 | Scales how strongly the map bends the normal. 0 leaves the surface as it is, 1 uses the map as it is, and a negative value turns bumps into dents. |

## Outputs

| Pin | Type |
| --- | --- |
| Normal | Vector3 |

## Notes

- The map's red channel bends the normal toward the image's right and green toward its top, as in glTF and OpenGL normal maps. For a DirectX-style map, whose green points down, turn on **Flip Green Channel** in the [Texture](../../assets/texture.md#settings).
- On a mesh with stored tangents, such as a model exported with them, the map bends along those, which is what a map baked for that model expects. Without them, each pixel works the directions out from the surface and its UVs.
- Stored tangents follow the mesh's first UV set. When **UV** is wired to anything else than an unchanged [**UV**](uv.md) node, the directions come from that UV instead.
- Connect the result to **Normal** on [**Material Output**](material-output.md) or [**Decal Output**](decal-output.md).
- Fragment stage only, so it cannot feed **World Position Offset**.
- Only in Surface, Landscape and Decal materials.
