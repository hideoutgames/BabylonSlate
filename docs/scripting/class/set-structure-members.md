---
node: struct.setMembers
---

# Set Structure Members

Returns a copy of a structure value with the fields you give replaced.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Structure | The value to copy. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Out | Structure | The copy, with each given field replaced and every other field as **In** had it. |

## Settings

| Setting | Description |
| --- | --- |
| Structure Type | The structure whose fields become the inputs. |

## Notes

- The node has one optional input for each field of the chosen structure. A field is replaced when its input is wired or holds a typed value, even a value such as 0 or an empty string. A field whose input is unwired and has no typed value keeps the value from **In**; reset an input in the **Inspector** to leave its field unchanged again.
- Structures are values, so **In** itself does not change. To change a structure variable, wire its Get into **In** and **Out** into its Set.
- A field **In** lacks, such as one added to the structure after the value was stored, reads as the field's default value in the Structure unless you give it.
- Renaming a field keeps its wire and typed value.
- **Add Node** lists the node for each structure in the project, named after it, such as **Set Stats Members**.
