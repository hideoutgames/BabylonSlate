---
node: color.blendLinearBurn
---

# Blend Linear Burn

Darkens Base by as much as Blend is below white.

## Inputs

| Pin | Type | Default |
| --- | --- | --- |
| Base | Any | 0 |
| Blend | Any | 1 |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Any |

## Notes

- Returns Base + Blend - 1.
- White (1) in Blend leaves Base unchanged.
- Each channel is blended separately. The result is not limited and can go below 0 or above 1: use [**Saturate**](saturate.md) afterwards to keep it between them.
