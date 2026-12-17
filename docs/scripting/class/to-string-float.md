---
node: literal.toStringFloat
---

# To String (Float)

Converts a Float to its text form, such as 1.5.

## Inputs

| Pin | Type |
| --- | --- |
| In | Float |

## Outputs

| Pin | Type |
| --- | --- |
| Out | String |

## Notes

- Whole numbers have no decimal part, so 2.0 becomes 2.
- Numbers are rounded for display: at most 6 significant digits without trailing zeros, and float noise near 0 shows as 0, so 0.1 + 0.2 becomes 0.3. The Float itself is unchanged ([numbers as text](../pin-types.md#numbers-as-text)).
