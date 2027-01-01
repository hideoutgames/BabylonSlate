---
node: color.hueShift
---

# Hue Shift

Turns the hue of a color round the color wheel.

## Inputs

| Pin | Type | Default | Description |
| --- | --- | --- | --- |
| Color | Vector3 | (1, 1, 1) |  |
| Shift | Float | 0 | In turns: 0.5 gives the opposite hue, and 1 is back at the start. |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Vector3 |

## Notes

- Grey stays as it is.
- It keeps the sum of red, green and blue, so a strong color can get a channel below 0. Use [**Saturate**](saturate.md) afterwards to keep it between 0 and 1.
- To set hue, saturation and lightness one by one, use [**RGB to HSL**](rgb-to-hsl.md).
