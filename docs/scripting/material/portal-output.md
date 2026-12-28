---
node: output.portal
---

# Portal Output

Receives how a Portal Material shows the view through a portal.

## Inputs

| Pin | Type | Default | Description |
| --- | --- | --- | --- |
| Mask | Float | 1 | Where the opening is. With Masked, it is cut where this is below Alpha Cutoff; with Translucent, the view fades from 0 (nothing) to 1. |
| Emissive | Vector3 | (0, 0, 0) | Light added over the view, such as a glowing rim. Values above 1 bloom. |
| Offset | Vector2 | (0, 0) | Moves where each pixel reads the view, as a share of the screen. |

## Notes

- Every Portal material needs exactly one. The view itself needs no node.
- [**UV**](uv.md) runs from 0 to 1 across the opening, whatever its size, with V 0 at the top.
- [**World Position**](world-position.md) is the place on the opening in the world, so a mask can stop at a world height. [**Fresnel**](fresnel.md) grows as the opening is seen from the side, for a view that fades or a rim that glows at an angle.
- Without **Emissive** and **Offset**, the view matches what is around the portal exactly.
- The mask changes only the look. Actors go through the whole rectangle.
- Only in Portal materials. Assign the material to a [Portal](../../components/portal.md) component.
