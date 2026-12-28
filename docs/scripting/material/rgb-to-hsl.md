---
node: color.rgbToHsl
---

# RGB to HSL

Converts a color to hue, saturation and lightness.

## Inputs

| Pin | Type | Default |
| --- | --- | --- |
| RGB | Vector3 | (1, 1, 1) |

## Outputs

| Pin | Type |
| --- | --- |
| HSL | Vector3 |

## Notes

- Hue, saturation and lightness each run from 0 to 1. Hue 0 is red, 1/3 is green and 2/3 is blue.
- RGB must be from 0 to 1. Put [**Saturate**](saturate.md) in front for a color that can be brighter, which otherwise gives an invalid saturation.
- Change a channel and convert back with [**HSL to RGB**](hsl-to-rgb.md) to shift a color's hue or saturation.
