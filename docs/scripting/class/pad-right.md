---
node: string.padRight
---

# Pad Right

Adds characters after a string until it reaches a length.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| String | String |  |
| Length | Int | Defaults to 0. |
| Pad Character | String | Defaults to a space. |

## Outputs

| Pin | Type |
| --- | --- |
| Out | String |

## Notes

- A string already that long is unchanged. An empty **Pad Character** pads with spaces.
- **Length** is at most 4096: a larger one pads to 4096 characters.
