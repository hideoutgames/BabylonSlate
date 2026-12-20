---
node: math.negate
---

# Negate

Flips the sign of a number, or points a vector the opposite way.

## Inputs

| Pin | Type |
| --- | --- |
| In | Int, Float, Vector2, Vector3 or Vector4 |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Int, Float, Vector2, Vector3 or Vector4 |

## Notes

- **In** takes the type of the wire connected to it, unless it already has a type the wire fits: an Int wired into a Float **In** keeps it a Float. When it is unconnected, pick the type with **Value Type** in the **Inspector**, or right-click **In** and choose a type under **Convert Pin**. With an Int wire connected, **Convert Pin** switches it between Int and Float.
- **Out** has the type of **In**. A vector has every component negated.
- While **In** has no type, wire or value yet, **Out** can connect to an Int or vector input, and **In** takes that input's type: drag from an Int input into empty space and pick Negate, and it arrives wired as an Int Negate.
