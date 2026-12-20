---
node: tags.hasAll
---

# Has All Tags

Returns true when a TagContainer matches every Tag in a second TagContainer.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Container | TagContainer |  |
| Queries | TagContainer | The Tags to look for. |
| Exact Match | Bool | When on, only identical Tags match and parent categories do not. |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Bool |

## Notes

- An empty **Queries** container returns true.
- Child Tags count as matches for their parent categories unless **Exact Match** is on.
