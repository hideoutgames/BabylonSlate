---
node: input.waterDepthFade
---

# Water Depth Fade

Returns how deep the water is below this point, how much of what lies below shows through, and fades for depth and edges.

Fade rises from 0 at the waterline to 1 in deep water, and Edge Fade shows how the water fades out at its edges.

## Inputs

| Pin | Type | Default | Description |
| --- | --- | --- | --- |
| Distance | Float |  | Centimetres of water over which Fade rises toward 1. The asset's **Depth Color Distance** when unconnected. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Depth | Float | Centimetres of water straight down from the surface. |
| Fade | Float | 1 − e^(−Depth / Distance): 0 at the waterline, near 1 at three times Distance. |
| Transmittance | Vector3 | How much of what lies below reaches the camera, per color channel: near 1 in the shallows, falling with Depth and with a flatter view. The colors Shallow Color lacks fade first. Built-in water uses the same amount. |
| Edge Fade | Float | 0 to 1: how much water there is at this point near the body's edges. It falls to 0 at a shore over the last few centimetres of depth where the shore is steep, and up to 40 cm where it is gentle (at High [Water Shading Detail](../../graphics/water.md#water-quality) and above, in water with waves). At an edge that meets no land, such as an Ocean's outer edge, it fades over several metres. 1 everywhere else. Built-in water fades the same way. |
| Shallow Scatter | Float | 0 to 1: how far the light the shallows scatter in **Shallow Color** hides the ground below them. The [Water Style](../../graphics/water.md#water-style) sets it; 0 in very clear water. |

## Notes

- With the scene behind the water available (see [**Water Scene Color**](water-scene-color.md)), Depth is measured down to whatever is seen below the water: a pool floor, a wall, a rock, or terrain. Over terrain it is never more than the terrain right below, even where a flat view sees farther out. Where nothing is below the water, or the scene is not available, it uses the terrain, or an estimate from the body's **Depth** that rises from its banks: far from any bank, open water is as deep as **Depth** says.
- Deep water with steep sides, such as a pool, is as dark near its edges as its depth makes it. For clearer water, raise the Water asset's **Depth Color Distance**.
- Beside an object in front of the water, such as one standing in it, Depth measures the scene just next to it, as Water Scene Color shows it there.
- Use Fade as the blend between Shallow and Deep Color, or as Opacity for soft shorelines.
- Multiply Opacity by Edge Fade so the water's edges fade out as built-in water's do. The Material has to be Translucent.
- To look like built-in water, [**Mix**](mix.md) from the deep water's color to [**Water Scene Color**](water-scene-color.md) with Transmittance as the blend.
- On meshes that are not water, Transmittance is 0.
- On meshes that are not water, Depth, Fade and Edge Fade are 1.
- Only in Surface and Landscape materials.
