---
node: landscape.uv
---

# Landscape Coordinates

Returns texture coordinates from the world X and Z position, for tiling textures across a landscape.

## Inputs

| Pin | Type | Default | Description |
| --- | --- | --- | --- |
| Tiling | Float | 0.001 | Texture repeats per world unit (centimetre): 0.001 repeats a texture every 10 metres. See [Units and Scale](../../start/units.md). |

## Outputs

| Pin | Type |
| --- | --- |
| UV | Vector2 |

## Notes

- U follows world X and V follows world -Z: seen from above with +Z away from you, a texture is upright, as on every surface ([UV coordinates](../../start/units.md#uv-coordinates)).
- Only in Landscape materials.
