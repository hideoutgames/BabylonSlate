---
node: ui.polygon
---

# Polygon

Returns masks for a regular polygon, such as a triangle, hexagon or octagon, and the distance to its edge in pixels.

## Inputs

| Pin | Type | Default | Description |
| --- | --- | --- | --- |
| Position (Pixels) | Vector2 |  | The point to test, measured from the bottom-left corner of the rectangle around the polygon. When unconnected, uses the pixel's Element Position from [**User Interface Input**](user-interface-input.md). |
| Size (Pixels) | Vector2 |  | The width and height of the rectangle around the polygon. When unconnected, uses the Element Size, so the polygon fills the element. |
| Sides | Float | 6 | How many sides the polygon has. Rounded to a whole number, and at least 3. |
| Corner Radius (Pixels) | Float | 0 | How round the corners are. The rounded corners stay inside the sharp polygon. |
| Rotation (Degrees) | Float | 0 | How far the polygon turns. At 0 a corner points straight up, and positive angles turn clockwise. |
| Border Width (Pixels) | Float | 0 | How wide the border is, measured inward from the edge. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Fill | Float | 1 inside the polygon and 0 outside. |
| Border | Float | 1 on the border, a band of Border Width just inside the edge, and 0 elsewhere. 0 everywhere when Border Width is 0. |
| Distance (Pixels) | Float | The signed distance to the edge: negative inside, positive outside. |

## Notes

- The corners sit on the ellipse that fits inside Size, so a polygon with an odd number of sides leaves a gap below it. A Size that is not square stretches the polygon to fit.
- On a square Size, Distance is exact everywhere. On a stretched Size it is exact at the edge and approximate away from it.
- Fill and Border are smoothed over one pixel at their edges, so the shape is antialiased at any size.
- For an icon or a badge, multiply Fill into **Opacity** on [**User Interface Output**](user-interface-output.md).
- For a border in another colour, use [**Mix**](mix.md) with the fill colour as A, the border colour as B and Border as Alpha.
- Only in User Interface materials, in the fragment stage.
