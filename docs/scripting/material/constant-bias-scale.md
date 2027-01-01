---
node: math.biasScale
---

# Constant Bias Scale

Adds Bias to Value, then multiplies by Scale.

## Inputs

| Pin | Type | Default |
| --- | --- | --- |
| Value | Any | 0 |
| Bias | Any | 1 |
| Scale | Any | 0.5 |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Any |

## Notes

- With its defaults it turns the range -1 to 1 into 0 to 1, such as a direction into a color.
- Bias 0 and Scale 1 leave Value unchanged.
- To name the ends of both ranges instead, use [**Remap**](remap.md).
