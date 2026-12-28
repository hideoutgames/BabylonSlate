---
node: string.padLeft
---

# Pad Left

Adds characters before a string until it reaches a length.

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

- "7" padded to 3 with "0" returns "007". A string already that long is unchanged.
- An empty **Pad Character** pads with spaces.
- **Length** is at most 4096: a larger one pads to 4096 characters.
