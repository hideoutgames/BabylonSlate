---
asset: Water
---

# Water

The look and waves shared by oceans, lakes, rivers and puddles. The same waves drive floating objects and script queries.

## Create

In the **Content Browser**, choose **New Asset > Rendering > Water**. Water draws a simulated ocean of many wave trains, with foam that gathers on breaking crests and fades slowly. The project's [Water Style](../graphics/water.md#water-style) sets the look of every value you leave at its default. For a look of your own, set a **Custom Material** (see [Custom water Materials](../graphics/water.md#custom-water-materials)).

## Editor

Double-tap the asset to open it. The window has **Preview** and an **Inspector**.

- **Preview** shows a lake of this water. Drag to orbit around its centre, above or below the surface; pinch or use the mouse wheel to zoom. Edits apply while the waves keep moving.
- The **Inspector** edits the look, waves, foam and surface detail. Settings marked "Render only" do not affect buoyancy or queries.
- **Refraction**, **Caustics** and **Object Reflections** show in scene viewports and Play, not in Preview.

## Settings

A setting left at its default takes its value from the [Water Style](../graphics/water.md#water-style); the row then shows that value. Typing a value equal to the default counts as leaving it. The defaults below are what a style that sets nothing draws.

| Setting | Description |
| --- | --- |
| Shallow Color, Deep Color, Foam Color | The water colors. |
| Opacity, Roughness, Reflection Strength, Refraction, Depth Color Distance | Water look. Depth Color Distance is the depth of water, in centimetres, that absorbs most light (default 650). |
| Caustics | Sunlight the waves focus into moving lines on level ground in shallow water. 0 is none. |
| Color Variation | How much the water's color varies from place to place over open water. |
| Object Reflections | Also reflects scene objects, following the project's Water Reflections quality. Off reflects only the sky. |
| Wave Height, Wave Length, Wave Speed, Wave Direction, Wave Spread | Size, spacing, speed and heading of the local wind sea. Wave Height and Wave Length are in centimetres ([Units and Scale](../start/units.md)). Wave Direction is in degrees: 0 heads along world X and 90 along world Z. Wave Length is the distance between the biggest crests, from 10 (0.1 m) for a pond to 200,000 (2 km) for open ocean, and is independent of Wave Height: a short length gives a choppy sea and a long one rolling waves. |
| Swell Height, Swell Length, Swell Direction | Long waves from a distant storm, rolling under the wind sea, in centimetres. Set Swell Height to 0 for none. |
| Choppiness | Sharper crests, and waves that also move the water sideways. 0 moves water only up and down. Very steep seas, tall waves on a short Wave Length, move sideways less so they do not fold into solid foam; their height is kept. |
| Peak Sharpness, Wave Seed | Shape and arrangement of the sea. Peak Sharpness gathers the waves around Wave Length. |
| Detail Waves | The share of short waves on top of the sea. |
| Foam Amount, Foam Width, Crest Foam, Surface Foam, Contact Foam Width | Shoreline, whitecap, open-water and contact foam. Foam Width and Contact Foam Width are how far a soft line of foam reaches from the shore of a [Landscape](../components/landscape.md) (default 80 cm) and from objects in the water (default 40 cm). A bank made of a mesh, such as a pool's wall, is an object. Surface Foam is thin foam left where waves broke (default 0, none). Crest Foam sets how much of the sea whitecaps cover, the same on any sea: 0.2 is a fresh breeze with scattered whitecaps and 1 a storm. Their foam trails each breaking crest for about one wave, and bodies with a lower Wave Scale foam less. Foam patterns drift slowly downwind along Wave Direction, faster on longer and faster waves. |
| Subsurface | Sunlight glowing through the crests of the waves. |
| Density | Kilograms per cubic metre, about 1000 for fresh water. Sets how much a floating object can carry. |
| Custom Material | An optional Surface Material that replaces the built-in shading. Waves and buoyancy still work. **Edit as Material** creates one from the look the Water Style draws and opens it; see [Custom water Materials](../graphics/water.md#custom-water-materials). |

## Use it

Place the asset from **Place Actors** to create a lake that uses it, or set **Water** on a water component such as [Water Ocean](../components/water-ocean.md). Water components with no asset use the default water in the project's Water Style.

## Related

- [Water](../graphics/water.md)
- [Water Ocean](../components/water-ocean.md)
- [Water Buoyancy](../components/water-buoyancy.md)
- [Material](material.md)
