---
node: input.environmentSample
---

# Environment Sample

Returns the color of the scene's environment lighting in a direction, blurred by roughness.

## Inputs

| Pin | Type | Default | Description |
| --- | --- | --- | --- |
| Direction | Vector3 | (0, 0, 1) | World-space direction to sample; a zero vector samples along +Z. |
| Roughness | Float | 0 | 0 is a sharp view of the environment and 1 is the blurriest. Values are limited to 0 to 1. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Linear Radiance | Vector3 | Environment color as linear radiance, before any tone mapping. |

## Notes

- On an object inside a [Reflection Probe](../../components/reflection-probe.md)'s box, returns what the probe captured instead. An object that goes between such a box and a place without environment lighting [holds the picture for one frame](../../components/reflection-probe.md#notes).
- Returns black where there is no environment lighting and no probe. The result ignores **Environment Influence** and the scene's environment intensity.
- Available in Surface, Landscape and Post-Process materials, in the fragment stage only, so it cannot feed **World Position Offset**.
