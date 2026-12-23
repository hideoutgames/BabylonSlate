---
node: flow.switchString
---

# Switch on String

Runs the output whose text matches a string value, or Default if none match.

## Inputs

| Pin | Type |
| --- | --- |
| In | Exec |
| Value | String |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Default | Exec | Runs when Value matches none of the cases. |

## Settings

| Setting | Description |
| --- | --- |
| Cases | The text values to match. Each value adds an output pin. |

## Notes

- Add the strings you want to match to **Cases**. Matching is case-sensitive, and each output shows its case exactly as written.
- A case whose output has nothing connected does nothing: **Default** does not run for it.
- A case cannot be empty or the same as another one: such an entry is ignored and the case keeps its text. Remove a case with its trash button.
