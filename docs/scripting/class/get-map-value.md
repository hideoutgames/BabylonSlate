---
node: map.get
---

# Get Map Value

Returns the value stored for a key, and whether the key exists.

## Inputs

| Pin | Type |
| --- | --- |
| Map | Map of Any to Any |
| Key | Any |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Value | Any | The stored value, or the type's default value when the key is missing. |
| Found | Bool | True when the map contains **Key**. |

## Notes

- When the key is missing, **Value** is the type's default value, such as 0, an empty string, false, an Enum's first member or a new [Structure](../structures-and-enums.md#missing-values) value.
