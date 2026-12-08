---
node: ui.star
---

# Star

Returns masks for a star with any number of points, and the distance to its edge in pixels.

## Inputs

| Pin | Type | Default | Description |
| --- | --- | --- | --- |
| Position (Pixels) | Vector2 |  | The point to test, measured from the bottom-left corner of the rectangle around the star. When unconnected, uses the pixel's Element Position from [**User Interface Input**](user-interface-input.md). |
| Size (Pixels) | Vector2 |  | The width and height of the rectangle around the star. When unconnected, uses the Element Size, so the star fills the element. |
| Points | Float | 5 | How many points the star has. Rounded to a whole number, and at least 3. |
| Inner Radius | Float | 0.5 | How far the inner corners are from the centre, as a share of the points' distance, from 0.05 (thin spikes) to 1. |
| Rotation (Degrees) | Float | 0 | How far the star turns. At 0 a point aims straight up, and positive angles turn clockwise. |
| Border Width (Pixels) | Float | 0 | How wide the border is, measured inward from the edge. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Fill | Float | 1 inside the star and 0 outside. |
| Border | Float | 1 on the border, a band of Border Width just inside the edge, and 0 elsewhere. 0 everywhere when Border Width is 0. |
| Distance (Pixels) | Float | The signed distance to the edge: negative inside, positive outside. |

## Notes

- The points sit on the ellipse that fits inside Size. A Size that is not square stretches the star to fit.
- On a square Size, Distance is exact everywhere. On a stretched Size it is exact at the edge and approximate away from it.
- Fill and Border are smoothed over one pixel at their edges, so the shape is antialiased at any size.
- For a rating star or a burst behind a reward, multiply Fill into **Opacity** on [**User Interface Output**](user-interface-output.md).
- Only in User Interface materials, in the fragment stage.
