---
node: color.toHsv
---

# Color To HSV

Splits a colour into hue, saturation and value.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Color | Color |  |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Hue | Float | The colour's place on the colour wheel, in degrees from 0 up to 360: 0 red, 120 green, 240 blue. |
| Saturation | Float | 0 for grey, 1 for the pure colour. |
| Value | Float | The brightest channel. |
| Alpha | Float | The colour's alpha, unchanged. |

## Notes

- A grey, black or white colour has Hue 0 and Saturation 0.
- Values above 1 in **Color**, from HDR colours, give a Value above 1.
- [HSV To Color](hsv-to-color.md) turns the four numbers back into a colour.
