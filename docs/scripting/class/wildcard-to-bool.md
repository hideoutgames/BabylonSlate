---
node: wildcard.to_bool
---

# Wildcard to Bool

Converts an Any value to a Bool and reports whether it worked.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| In | Any | The value to convert. Accepts any type. |
| Fallback | Bool | Used for **Value** when the conversion fails. Defaults to false. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Out | Exec |  |
| Success | Bool | True when the value has the requested type. |
| Value | Bool | The converted value, or **Fallback** when the conversion fails. |

## Notes

- Succeeds only when the value is a Bool.
- When the value has a different type, **Success** is false and **Value** is **Fallback**.
