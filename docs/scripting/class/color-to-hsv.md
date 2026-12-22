---
node: color.toHsv
---

# Color to HSV

Splits a color into hue, saturation and value.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Color | Color |  |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Hue | Float | The color's place on the color wheel, in degrees from 0 up to 360: 0 red, 120 green, 240 blue. |
| Saturation | Float | 0 for grey, 1 for the pure color. |
| Value | Float | The brightest channel. |
| Alpha | Float | The color's alpha, unchanged. |

## Notes

- A grey, black or white color has Hue 0 and Saturation 0.
- Values above 1 in **Color**, from HDR colors, give a Value above 1.
- [HSV to Color](hsv-to-color.md) turns the four numbers back into a color.
