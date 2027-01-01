---
node: noise.vector
---

# Vector Noise

Returns 3D noise with three channels for a position: random colors, slopes, flow directions or the nearest cell point.

This is the Vector Noise node of Unreal Engine.

## Inputs

| Pin | Type | Default | Description |
| --- | --- | --- | --- |
| Position | Vector3 |  | The position to sample; the mesh or screen UV when unconnected. Multiply it to change the scale of the noise. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| XYZ | Vector3 | See **Function**. |
| W | Float | See **Function**. 1 where the function has no value for it. |

## Settings

| Setting | Default | Description |
| --- | --- | --- |
| Function | Cellnoise | What the node returns, below. |
| Tiling | Off | Repeats the pattern without a seam. |
| Tile Size | 300 | How far apart the repeats are, in units of Position. Used when **Tiling** is on. |

| Function | XYZ | W |
| --- | --- | --- |
| Cellnoise | A random color from 0 to 1, the same everywhere inside one cell of size 1 | 1 |
| Perlin 3D Noise | Three independent soft noises, each from -1 to 1 | 1 |
| Perlin Gradient | The direction in which the soft noise in W rises, and how steeply | The noise, from -1 to 1 |
| Perlin Curl | A flow direction that never gathers or spreads, as in smoke and water | 1 |
| Voronoi | The position of the nearest cell point | The distance to it |

## Use it

- **Random value per tile or brick:** connect the UV times the number of tiles, with **Cellnoise**.
- **One color for each Voronoi cell:** connect XYZ of a **Voronoi** node to Position of a second Vector Noise with **Cellnoise**.
- **Bumps without a normal map:** subtract **Perlin Gradient** times a strength from the normal, then [**Normalize**](normalize.md).

## Notes

- XYZ of **Perlin Gradient** reaches a length of about 7, and that of **Perlin Curl** about 16. Multiply it down, or use [**Normalize**](normalize.md) where only the direction matters.
- The three Perlin functions tile at the multiple of 3 nearest to **Tile Size**.
- **Voronoi** returns positions as they are given in Position, also when it tiles.
- **Cellnoise** is very cheap. **Voronoi** is the most expensive.
- The pattern is the same on every device and every time the game runs.
- Compared with Unreal Engine: an unconnected Position reads the UV and not the world position, **Quality** is left out (Voronoi always searches 27 cells), and the patterns are of the same kinds but not the same picture.
