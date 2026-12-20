---
node: enum.fromInt
---

# Int to Enum

Returns the enum member that has a value, and whether one does.

## Inputs

| Pin | Type |
| --- | --- |
| In | Int |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Out | Enum | The first member, in list order, whose **Value** in the Enum asset equals **In**. |
| Found | Bool | True when a member has that value. |

## Settings

| Setting | Description |
| --- | --- |
| Enum Type | The enum the node works with. |

## Notes

- When no member has the value, **Out** is the enum's first member and **Found** is false. An enum with no members returns an empty value.
- **Add Node** lists the node for each enum in the project, named after it, such as **Int to Team**.
