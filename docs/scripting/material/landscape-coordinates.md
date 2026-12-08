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

- Only in Landscape materials.
