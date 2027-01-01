---
node: color.blendDifference
---

# Blend Difference

Returns how far Base and Blend are apart.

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

- Returns Base - Blend without its sign.
- Black (0) in Blend leaves Base unchanged, and white inverts it.
- Each channel is blended separately. The result is not limited and can go below 0 or above 1: use [**Saturate**](saturate.md) afterwards to keep it between them.
