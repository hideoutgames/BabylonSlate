---
node: color.gradient
---

# Gradient

Maps a Value from 0 to 1 onto a color gradient that you edit in the **Inspector**.

## Inputs

| Pin | Type | Default |
| --- | --- | --- |
| Value | Float | 0 |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Vector3 |

## Settings

| Setting | Description |
| --- | --- |
| Gradient Stops | The color stops, from 2 to 32. Each has a Position from 0 to 1 and a Color. |

## Notes

- Values below the first stop or above the last stop use that stop's color.
- Of several stops at the same Position, only the last one counts. For a hard edge, place two stops close together.
- Stop colors are picked like a [Color](color.md) node's and blended in linear space.
