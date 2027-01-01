---
node: input.twoSidedSign
---

# Two Sided Sign

Returns 1 on the outside of the mesh and -1 on its inside.

## Outputs

| Pin | Type |
| --- | --- |
| Sign | Float |

## Notes

- The inside only shows with **Two Sided** on in the material.
- To color the sides differently, wire it into **A** of [**If**](if.md) and leave B at 0: **A > B** is the outside, **A < B** the inside.
- A mesh mirrored by a negative scale keeps its outside.
- Only in Surface and Landscape materials.
