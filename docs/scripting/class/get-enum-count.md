---
node: enum.count
---

# Get Enum Count

Returns how many members an enum has.

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Out | Integer | The number of members in the Enum asset. |

## Settings

| Setting | Description |
| --- | --- |
| Enum Type | The enum the node works with. |

## Notes

- The count follows the Enum asset: adding or removing a member changes it the next time the graph compiles.
- **Add Node** lists the node for each enum in the project, named after it, such as **Get Team Count**.
