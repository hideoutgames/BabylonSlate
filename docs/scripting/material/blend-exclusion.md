---
node: color.blendExclusion
---

# Blend Exclusion

Inverts Base by Blend, with less contrast than Blend Difference.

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

- Returns Base + Blend - 2 x Base x Blend.
- Black (0) in Blend leaves Base unchanged, white inverts it, and mid grey (0.5) gives mid grey.
- Each channel is blended separately. The result is not limited and can go below 0 or above 1: use [**Saturate**](saturate.md) afterwards to keep it between them.
