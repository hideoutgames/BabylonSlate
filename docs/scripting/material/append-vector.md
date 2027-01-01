---
node: vector.append
---

# Append Vector

Joins two values into one longer vector: the channels of A, then those of B.

## Inputs

| Pin | Type | Default |
| --- | --- | --- |
| A | Any | 0 |
| B | Any | 0 |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Out | Any | As many channels as A and B have together. |

## Notes

- A Vector2 in A and a Float in B give a Vector3, such as a UV with a third coordinate.
- The result has 4 channels at most. With more, the Material does not compile: take fewer with [**Component Mask**](component-mask.md) or [**Swizzle**](swizzle.md) first.
- To build a vector from single numbers, [**Combine**](combine.md) takes up to four at once.
