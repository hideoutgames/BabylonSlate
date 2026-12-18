---
node: object.notEquals
---

# Not Equal Object

Returns true when two references point to different objects.

## Inputs

| Pin | Type |
| --- | --- |
| A | Object Reference |
| B | Object Reference |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Boolean |

## Notes

- An empty reference and a reference to a destroyed object both count as None, so either equals an unconnected pin, like [**Is Valid**](is-valid.md) reading false.
- An unconnected **A** or **B** is None.
