---
node: color.blendSoftLight
---

# Blend Soft Light

Darkens Base a little where Blend is dark and lightens it where Blend is light, like a soft light.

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

- Where Blend is below 0.5 it returns Base x (Blend + 0.5), elsewhere 1 - (1 - Base) x (1.5 - Blend).
- Image editors use a smoother curve, so their Soft Light differs a little from this one.
- Mid grey (0.5) in Blend leaves Base unchanged.
- Each channel is blended separately. The result is not limited and can go below 0 or above 1: use [**Saturate**](saturate.md) afterwards to keep it between them.
