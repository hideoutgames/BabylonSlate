---
node: color.blendColorDodge
---

# Blend Color Dodge

Brightens Base by Blend, most where Base is bright, as Color Dodge does in an image editor.

## Inputs

| Pin | Type | Default |
| --- | --- | --- |
| Base | Any | 0 |
| Blend | Any | 0 |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Any |

## Notes

- Returns Base / (1 - Blend).
- Black (0) in Blend leaves Base unchanged. White makes anything but black very bright.
- Each channel is blended separately. The result is not limited and can go below 0 or above 1: use [**Saturate**](saturate.md) afterwards to keep it between them.
