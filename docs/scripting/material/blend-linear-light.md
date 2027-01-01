---
node: color.blendLinearLight
---

# Blend Linear Light

Darkens or brightens Base by twice as much as Blend is below or above mid grey.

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

- Returns Base + 2 x Blend - 1.
- Mid grey (0.5) in Blend leaves Base unchanged.
- Each channel is blended separately. The result is not limited and can go below 0 or above 1: use [**Saturate**](saturate.md) afterwards to keep it between them.
