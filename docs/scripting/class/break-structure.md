---
node: struct.break
---

# Break Structure

Splits a structure value into its individual fields.

## Inputs

| Pin | Type |
| --- | --- |
| In | Structure |

## Settings

| Setting | Description |
| --- | --- |
| Structure Type | The structure whose fields become the outputs. |

## Notes

- The node has one output for each field of the chosen structure. Renaming a field keeps the wires from its output.
- A field the value lacks, such as one added to the structure after the value was stored, reads as its type's default, such as 0 or an empty string.
- **Add Node** lists a Break row for each structure in the project.
