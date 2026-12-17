---
node: array.resize
---

# Resize Array

Returns a copy of an array cut or extended to a size.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Array | Array of Wildcard |  |
| Size | Integer |  |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |
| Out | Array of Wildcard |

## Notes

- New items take the item type's default value, such as 0 or an empty string.
- **Size** is at most 100000: a larger Size gives 100000 items, and a Size below 0 empties the Array.
