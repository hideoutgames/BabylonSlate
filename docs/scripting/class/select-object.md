---
node: select.object
---

# Select Object

Returns one of two Object Reference values, chosen by a Bool condition.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Condition | Bool | When true, **Out** is the **True** value; otherwise it is the **False** value. |
| False | Object Reference |  |
| True | Object Reference |  |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Object Reference |

## Notes

- An unconnected **False** or **True** is None.
- **Out** is an Object Reference: use [**Cast to**](cast-to.md) to use it as an actor or another Class.
