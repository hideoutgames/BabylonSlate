---
node: color.desaturate
---

# Desaturate

Blends a color toward grey by the amount set in Level.

## Inputs

| Pin | Type | Default |
| --- | --- | --- |
| Color | Vector3 | (1, 1, 1) |
| Level | Float | 1 |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Vector3 |

## Notes

- A Level of 0 keeps the color and 1 gives grey.
- The grey is how bright the color looks, as [**Luminance**](luminance.md) gives it: green counts most and blue least.
