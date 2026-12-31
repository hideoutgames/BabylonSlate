---
node: color.blendHardLight
---

# Blend Hard Light

Darkens Base where Blend is dark and lightens it where Blend is light, like a harsh light.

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

- Where Blend is below 0.5 it returns 2 x Base x Blend, elsewhere 1 - 2 x (1 - Base) x (1 - Blend).
- Mid grey (0.5) in Blend leaves Base unchanged.
- [**Blend Overlay**](blend-overlay.md) is the same with Base deciding instead of Blend.
- Each channel is blended separately. The result is not limited and can go below 0 or above 1: use [**Saturate**](saturate.md) afterwards to keep it between them.
