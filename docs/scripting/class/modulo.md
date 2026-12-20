---
node: math.mod
---

# Modulo

Returns the remainder after dividing one number by another.

## Inputs

| Pin | Type |
| --- | --- |
| A | Int or Float |
| B | Int or Float |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Int or Float |

## Notes

- Each operand is an Int or a Float. Connect a wire to an operand and it takes the wire's type, unless the operand already has a type the wire fits: an Int wired into a Float operand keeps it a Float. On a new node, connecting one operand gives the other operand the same type while that one is unconnected and has no value of its own. A new node whose operands have no type, wire or value yet can also connect **Out** to an Int input, and both operands become Ints: drag from an Int input into empty space and pick Modulo, and it arrives wired as an Int operation. For an unconnected operand, pick the type with **A Type** or **B Type** in the **Inspector**, or right-click the pin and choose a type under **Convert Pin**. A connected operand offers only the types its wire fits there: an operand with an Int wire can be an Int or a Float.
- **Out** is an Int when both operands are Ints, else a Float.
- The result has the sign of **A**. A **B** of zero gives 0.
