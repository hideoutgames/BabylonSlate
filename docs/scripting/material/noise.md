---
node: noise.levels
---

# Noise

Returns 3D noise for a position, built from several levels of detail, for clouds, rock, rust, water and worn edges.

This is the Noise node of Unreal Engine.

## Inputs

| Pin | Type | Default | Description |
| --- | --- | --- | --- |
| Position | Vector3 |  | The position to sample; the mesh or screen UV when unconnected. |
| Scale | Float | 1 | Multiplies Position. A lower value makes the pattern larger. |
| Level Scale | Float | 2 | How much finer, and weaker, each level is than the one before. Values below 1 count as 1. |
| Output Min | Float | -1 | The low end of the result. |
| Output Max | Float | 1 | The high end of the result. |
| Filter Width | Float | 0 | Fades out the levels that are finer than this width, measured as Position is. 0 keeps them all. |

## Outputs

| Pin | Type |
| --- | --- |
| Value | Float |

## Settings

| Setting | Default | Description |
| --- | --- | --- |
| Function | Simplex | The pattern of each level, below. |
| Levels | 6 | How many levels are added up, 1 to 10. Each costs as much as the first. |
| Turbulence | On | Adds the size of each level without its sign, which gives creases and billows instead of soft hills. |
| Tiling | Off | Repeats the pattern without a seam. |
| Repeat Size | 512 | How far apart the repeats are, in units of Position × Scale. Used when **Tiling** is on. |

| Function | Pattern | Cost of a level, against Value | With Tiling |
| --- | --- | --- | --- |
| Simplex | Soft hills with no visible grid | 2 times | 2 times |
| Gradient | Soft hills, which follow the axes a little | 3 times | 4 times |
| Value | Blocky and the least even | 1 | 3 times |
| Voronoi | Cells: low at a point, high between points | 6 times | 8 times |

## How it adds up

Level 0 samples the function at P = Position × Scale, and level i at P × Level Scale^i. The function gives n from -1 to 1. For Voronoi that is 2 × distance - 1, with the distance to the nearest point held at 1.

- Without **Turbulence**: Sum = n₀ + n₁ / Level Scale + n₂ / Level Scale² and so on, and Value = Output Min + (Output Max - Output Min) × (Sum / 2 + 0.5).
- With **Turbulence**: Sum adds the absolute values, and Value = Output Min + (Output Max - Output Min) × Sum.
- **Filter Width** multiplies level i, and every finer one, by 1 - Filter Width × Scale × Level Scale^i, and by 0 where that is below 0.

## Notes

- For soft noise from 0 to 1, turn **Turbulence** off and set **Output Min** to 0.
- One level stays between **Output Min** and **Output Max**. Several together can go past them. Add a [**Clamp**](clamp.md) where that matters.
- Units are centimetres with [**World Position**](world-position.md), so start with a **Scale** near 0.01: a pattern about a metre across.
- A pattern far away flickers when its finest levels are smaller than a pixel. Connect the length of [**Fwidth**](fwidth.md) of the position to **Filter Width**, or use fewer levels.
- To tile, use a whole **Level Scale**. **Simplex** repeats at the multiple of 3 nearest to **Repeat Size**.
- The pattern is the same on every device and every time the game runs.
- Noise is among the most expensive nodes. For a large surface on a phone, use few levels, or a texture.

## Compared with Unreal Engine

- An unconnected Position reads the UV, as the other noise nodes do, where Unreal reads the world position. At Scale 1 that is less than one cell across a mesh: raise **Scale**, or connect [**World Position**](world-position.md).
- The functions that read a noise texture, Fast Gradient among them, and the **Quality** setting are left out. Voronoi always searches 27 cells, as at Unreal's Quality 3.
- **Scale**, **Level Scale**, **Output Min** and **Output Max** are pins, so they can change while the game runs.
- The patterns are of the same kinds, but not the same picture.
