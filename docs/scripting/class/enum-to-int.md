---
node: enum.toInt
---

# Enum To Int

Returns the value an enum member has in its Enum asset.

## Inputs

| Pin | Type |
| --- | --- |
| In | Enum |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Out | Integer | The member's value, from 0 to 255, as set in the Enum asset. |

## Settings

| Setting | Description |
| --- | --- |
| Enum Type | The enum the node works with. Connecting an enum pin sets it automatically. |

## Notes

- **Out** is the member's **Value** from the Enum asset, not its position in the list. Use [**For Each Enum**](for-each-enum.md) for positions.
- A value that names no member, such as a custom easing curve on an **Easing Curve** pin, returns -1.
- **Add Node** lists the node for each enum in the project, named after it, such as **Team To Int**.
