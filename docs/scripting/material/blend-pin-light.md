---
node: color.blendPinLight
---

# Blend Pin Light

Replaces only the parts of Base that are lighter than a dark Blend, or darker than a light one.

## Inputs

| Pin | Type | Default |
| --- | --- | --- |
| Base | Any | 0 |
| Blend | Any | 0.5 |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Any |

## Notes

- Where Blend is below 0.5 it returns the smaller of Base and 2 x Blend, elsewhere the larger of Base and 2 x Blend - 1.
- Mid grey (0.5) in Blend leaves Base unchanged.
- Each channel is blended separately. The result is not limited and can go below 0 or above 1: use [**Saturate**](saturate.md) afterwards to keep it between them.
