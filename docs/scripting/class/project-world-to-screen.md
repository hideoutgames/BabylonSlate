---
node: camera.projectWorldToScreen
---

# Project World to Screen

Returns where a point in the world shows on the game view.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| World Location | Vector3 | The point to project. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Screen Position | Vector2 | In pixels from the top-left corner of the game view, the same pixels as [Get Cursor Position](get-cursor-position.md). Outside the view's size when the point is off screen. |
| Behind Camera | Boolean | True when the point is behind the camera. **Screen Position** is then mirrored through the centre of the view. |

## Notes

- Uses the view the Scene is drawn through: the possessed camera's, otherwise the Scene's 2D camera. Called from a Scene Layer, it still uses the Scene's view.
- An orthographic camera shows everything in front of its position. In a 2D Scene nothing is behind the camera, and a point's Z-Order does not change where it shows.
- The pixels are the game view's, not a Scene Layer's design units.
- [Deproject Screen to World](deproject-screen-to-world.md) goes the other way.
