---
node: color.blendColorBurn
---

# Blend Color Burn

Darkens Base by Blend and strengthens its contrast, as Color Burn does in an image editor.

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

- Returns 1 - (1 - Base) / Blend. A Blend below 0.00001 counts as 0.00001, so black makes everything but white far darker than 0.
- White (1) in Blend leaves Base unchanged.
- Each channel is blended separately. The result is not limited and can go below 0 or above 1: use [**Saturate**](saturate.md) afterwards to keep it between them.
