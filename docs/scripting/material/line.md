---
node: ui.line
---

# Line

Returns masks for a straight line with round ends, and the distance to its edge in pixels.

## Inputs

| Pin | Type | Default | Description |
| --- | --- | --- | --- |
| Position (Pixels) | Vector2 |  | The point to test, measured from the element's top-left corner. When unconnected, uses the pixel's Element Position from [**User Interface Input**](user-interface-input.md). |
| Start (Pixels) | Vector2 | (0, 0) | Where the line starts, in the same pixels as Position. |
| End (Pixels) | Vector2 | (100, 100) | Where the line ends. |
| Thickness (Pixels) | Float | 4 | How wide the line is. Each end is rounded off by a half circle of this width. |
| Border Width (Pixels) | Float | 0 | How wide the border is, measured inward from the edge. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Fill | Float | 1 on the line and 0 elsewhere. |
| Border | Float | 1 on the border, a band of Border Width just inside the edge, and 0 elsewhere. 0 everywhere when Border Width is 0. |
| Distance (Pixels) | Float | The signed distance to the edge: negative inside, positive outside. |

## Notes

- Start and End are measured from the element's top-left corner, like Position, with Y growing downward. To draw from corner to corner whatever the element's size, wire the Element Size from [**User Interface Input**](user-interface-input.md) into End.
- When Start and End are the same point, the line is a dot of Thickness across.
- Fill and Border are smoothed over one pixel at their edges, so the line is antialiased at any angle.
- For a divider or a connector, multiply Fill into **Opacity** on [**User Interface Output**](user-interface-output.md).
- Only in User Interface materials, in the fragment stage.
