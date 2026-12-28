---
node: array.get
---

# Get Array Item

Returns the item at an index, and whether that index exists.

## Inputs

| Pin | Type |
| --- | --- |
| Array | Array of Any |
| Index | Int |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Out | Any |  |
| Success | Bool | True when **Index** points at an item in the array. |

## Notes

- Indexes start at 0. A negative or out-of-range **Index** returns the type's default value, such as 0, an empty string, false, an Enum's first member or a new [Structure](../structures-and-enums.md#missing-values) value.
