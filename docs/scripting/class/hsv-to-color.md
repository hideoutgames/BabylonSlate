---
node: color.fromHsv
---

# HSV To Color

Builds a colour from hue, saturation and value.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Hue | Float | Degrees around the colour wheel: 0 red, 120 green, 240 blue. It wraps, so 360 is red again and -120 is blue. |
| Saturation | Float | 0 for grey, 1 for the pure colour. Defaults to 1, and is held to 0 to 1. |
| Value | Float | Brightness from 0 (black) to 1. Defaults to 1, and is held to 0 to 1. |
| Alpha | Float | Defaults to 1. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Color | Color |  |

## Notes

- Animate **Hue** to cycle through the colours of the rainbow at full brightness.
- [Color To HSV](color-to-hsv.md) splits a colour back into these numbers.
