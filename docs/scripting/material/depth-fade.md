---
node: input.depthFade
---

# Depth Fade

Returns 0 where the surface touches what is behind it, rising to 1 once that is Distance behind.

Use it for foam lines on [water you make yourself](../../graphics/water.md#custom-water-on-any-mesh), the glow where a force field meets a wall, or a fog plane without a hard edge.

## Inputs

| Pin | Type | Default | Description |
| --- | --- | --- | --- |
| Distance | Float | 100 | How far behind the surface something must be for Fade to reach 1, in centimetres. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Fade | Float | 0 at a contact, 1 from Distance on and where nothing is behind the surface. |

## Notes

- **One Minus** Fade is a line along everything that touches the surface. Pass it through [**Smooth Step**](smooth-step.md) for a crisper one.
- As a Translucent Material's Opacity, Fade softens the edge where the surface meets other geometry.
- The distance is measured straight into the view, so a line looks wider seen from above than along the surface.
- It sees what is solid: Opaque and Masked Materials. Translucent surfaces, particles, decals, built-in water and other surfaces that read the scene's depth are not behind anything.
- Beside an object in front of the surface, Fade reads the scene just next to it, so objects in front get no line around them.
- An Opaque or Masked Material that uses it stays solid, but [draws after the rest of the scene](../../graphics/materials.md#materials-that-read-the-scenes-depth).
- Works in scene viewports, Play and High and Full Quality [Render Target Captures](../../components/render-target-capture.md), at every quality level. Fade is 1 in Fast captures, Mirrors, Reflection Probes, water's planar reflections and Scene Layers, and in the Material Preview and thumbnails, where nothing is behind the shape.
- Only in Surface materials, in the fragment stage.
