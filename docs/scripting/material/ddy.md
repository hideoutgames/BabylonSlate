---
node: derivative.ddy
---

# DDY

Returns how much Value changes between neighbouring pixels in the vertical screen direction.

## Inputs

| Pin | Type | Default |
| --- | --- | --- |
| Value | Any | 0 |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Any |

## Notes

- Positive where Value grows toward the top of the screen, so the V of [**Screen UV**](screen-uv.md), which grows downward, gives a negative result.
- Fragment stage only, so it cannot feed **World Position Offset**.
- Needs derivative support on the device.
