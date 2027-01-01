---
node: enum.forEach
---

# For Each Enum

Runs Loop Body once for every member of an enum, in list order.

## Inputs

| Pin | Type |
| --- | --- |
| In | Exec |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Loop Body | Exec |  |
| Value | Enum | The member for the current pass. |
| Index | Int | Position of the member in the enum's list, starting at 0. |
| Completed | Exec |  |

## Settings

| Setting | Description |
| --- | --- |
| Enum Type | The enum whose members the loop visits. |

## Notes

- Members are visited in the order the Enum asset lists them. An enum with no members skips Loop Body and runs **Completed**.
- Connect [**Break**](break.md) inside Loop Body to leave the loop early, after the pass that is running. **Completed** then runs.
- **Add Node** lists the node for each enum in the project, named after it, such as **For Each Team**.
