---
node: vector.deriveNormalZ
---

# Derive Normal Z

Works out the Z of a tangent-space normal from its X and Y.

## Inputs

| Pin | Type | Default | Description |
| --- | --- | --- | --- |
| XY | Vector2 | (0, 0) | X and Y of the normal, each from -1 to 1. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Normal | Vector3 | XY with Z = the square root of 1 - X² - Y². |

## Notes

- For normal maps that store only red and green. Turn the texture's 0 to 1 into -1 to 1 first, with [**Remap**](remap.md).
- To use the result on a surface, run it through [**Constant Bias Scale**](constant-bias-scale.md) and into **Packed** of [**Normal Map**](normal-map.md).
- Z is 0 where X and Y are too long for a normal.
