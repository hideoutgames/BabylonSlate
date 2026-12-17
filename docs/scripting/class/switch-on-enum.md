---
node: enum.switch
---

# Switch On Enum

Runs one execution path depending on which enum member a value holds.

## Inputs

| Pin | Type |
| --- | --- |
| In | Exec |
| Value | Enum |

## Outputs

| Pin | Type |
| --- | --- |
| Default | Exec |

## Settings

| Setting | Description |
| --- | --- |
| Enum Type | The enum the node works with. Connecting an enum pin sets it automatically. |

## Notes

- The node has one execution output for each member of the enum, plus **Default**.
- **Default** runs only when the value matches no member, such as a value stored before its member was deleted. A member whose output has nothing connected does nothing: **Default** does not run for it.
