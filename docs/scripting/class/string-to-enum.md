---
node: enum.fromString
---

# String to Enum

Returns the enum member with a name, and whether one has it.

## Inputs

| Pin | Type |
| --- | --- |
| In | String |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Out | Enum | The member whose name is exactly **In**. |
| Found | Boolean | True when a member has that name. |

## Settings

| Setting | Description |
| --- | --- |
| Enum Type | The enum the node works with. |

## Notes

- Names match exactly, including case, as the Enum asset spells them: `Red` finds **Red**, `red` does not. [**To String (Enum)**](to-string-enum.md) returns the same spelling.
- When no member has the name, **Out** is the enum's first member and **Found** is false. An enum with no members returns an empty value.
- **Add Node** lists the node for each enum in the project, named after it, such as **String to Team**.
