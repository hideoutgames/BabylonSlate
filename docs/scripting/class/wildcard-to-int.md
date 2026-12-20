---
node: wildcard.to_int
---

# Wildcard to Int

Converts an Any value to an Int and reports whether it worked.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| In | Any | The value to convert. Accepts any type. |
| Fallback | Int | Used for **Value** when the conversion fails. Defaults to 0. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Out | Exec |  |
| Success | Bool | True when the value has the requested type. |
| Value | Int | The converted value, or **Fallback** when the conversion fails. |

## Notes

- Succeeds only when the value is an Int. To convert a Float, use [**Float to Int**](float-to-int.md).
- When the value has a different type, **Success** is false and **Value** is **Fallback**.
