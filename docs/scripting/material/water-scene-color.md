---
node: input.waterSceneColor
---

# Water Scene Color

Returns the scene behind the water at this point, bent by the waves as built-in Refraction bends it and lit by the sunlight they focus.

## Inputs

| Pin | Type | Default | Description |
| --- | --- | --- | --- |
| Normal | Vector3 |  | The surface normal that bends the view. The [**Water Waves**](water-waves.md) Normal when unconnected, else straight up. |
| Refraction | Float |  | How far the view bends. The asset's **Refraction** when unconnected. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Color | Vector3 | Linear color of what lies behind the water. Black where Available is 0. |
| Available | Float | 1 where Color came from the scene, 0 where it is not available. It eases from 0 to 1 just behind the silhouette of an object in front of the water. |

## Notes

- The scene behind the water is available in scene viewports and Play when the Material's **Blend Mode** is Translucent and the project's **Water Refraction** quality is on, or water in view reflects objects at Screen Space [Water Reflections](../../graphics/water.md#water-quality), which copies the scene too. It is not available in the material preview or in captures.
- Mix toward your own color with Available, so the water still looks right where the scene is not available. Built-in water mixes toward the color of light, sunlit ground there, then tints it by the [**Water Depth Fade**](water-depth-fade.md) Transmittance.
- The asset's **Caustics** draw the sunlight the waves focus into moving lines on level, sunlit ground in shallow water. They need a **Directional Light** that is clearly brighter than the sky light, and show at Medium [Water Shading Detail](../../graphics/water.md#water-quality) and above, not in orthographic views.
- In fog, what lies behind the water is already fogged. Color comes back with the Material's own fog taken out, so after the Material's fog the background keeps its fog once, as through built-in water. Mix or tint it into the Material's color; other uses, such as raising it to a power, can fog it unevenly.
- Never shows anything in front of the water, such as an object standing in it. Beside such an object, it shows the scene just next to it instead, as built-in water does.
- Only in Surface and Landscape materials.
