---
node: water.sampleSurface
---

# Sample Water Surface

Samples the rendered water surface at a world position, including wave motion.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Exec | Exec |  |
| World Position | Vector3 |  |
| Water Actor | Actor Reference | Limits the sample to one water actor. Leave empty to use any water at the position. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Then | Exec |  |
| Found | Bool |  |
| Surface Height | Float | Height of the water surface in world space. |
| Immersion Depth | Float | How far the position is below the surface. Negative when it is above the surface. |
| Water Depth | Float | How deep the water body is, from its surface down: its **Depth**. |
| Surface Normal | Vector3 | The direction the surface faces at the sample point. |
| Water Velocity | Vector3 | The current plus wave motion. X and Z rock back and forth with the waves and average to zero at a fixed point. Y is how fast the surface height changes at this X/Z. |
| Bank Distance | Float | How far the position is from the water's edge, in world units. |
| Water Actor | Actor Reference |  |

## Notes

- **Found** is false when no water covers the position. The other outputs then read as empty, with a straight-up normal.
- A position below the water body's floor, such as a cellar under a puddle, is still found. It is in the water while **Immersion Depth** is not more than **Water Depth**.
- Inside a [Water Removal Volume](../../components/water-removal-volume.md) there is no water. From above the water, there is none where a volume holds the surface.
- Water Quality settings do not change the result.
