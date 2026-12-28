---
component: 2DPainterComponent
---

# 2D Painter

A transparent drawing surface for lines, shapes and paths that you draw from a script.

## Add it

Select an actor in a Scene Layer, then choose **Add Component > Helpers > 2D Painter**. You can also place a ready-made actor from **Place Actors > Helpers > 2D Painter**.

## Settings

| Setting | Description |
| --- | --- |
| Width, Height | Size of the drawing area in layer units, centred on the component, 0.1 or more. Default 1000. |
| Pixels per Unit | Raster quality: canvas texels per layer unit (pixel), 0.01 to 16. Default 1; raise it to paint sharper on a high-density screen. The surface is limited to 4096 pixels per side and four million pixels in total. |
| Clear Each Frame | Clears the drawing before each frame. Turn it off to keep drawing until you call Clear. Default on. |
| Fill, Stroke | Whether shapes are filled, outlined or both. Default on. |
| Fill Color, Stroke Color | Colors with alpha. Default white. |
| Stroke Width | Line width in layer units, 0 or more. Default 2. |
| Line Cap | Butt, Round or Square. Default Butt. |
| Line Join | Miter, Round or Bevel. Default Miter. |
| Fill Rule | Nonzero or Even Odd. Decides which areas count as inside a path. Default Nonzero. |
| Opacity | Fades the drawing, from 0 (invisible) to 1 (default) ([Opacity](../scenes/scene-layers.md#opacity)). |
| Hit Test | Ignore (default), Block or Pass Through. Uses the drawing area. |

## Scripting

Draw from a graph with the component's functions. Each returns a Success pin that is false when the call is rejected.

- Shapes: Draw Line, Draw Polyline, Draw Polygon, Draw Rectangle, Draw Circle, Draw Ellipse.
- Paths: Begin Path, Move to, Line to, Quadratic Curve to, Bezier Curve to, Arc, Close Path, Fill Path, Stroke Path.
- Masks and clearing: Push Mask, Pop Mask, Cut Out Path, Clear.

Positions are in pixels with positive Y pointing up, centred on the drawing area: a 1000 × 1000 px area spans −500 to 500 on each axis. The current Fill, Stroke, color, width, cap and join settings are applied when a shape or path is drawn. Draw Line and Draw Polyline are always outlined and never filled, whatever **Fill** and **Stroke** say, as Fill Path only fills and Stroke Path only outlines. Arc takes its **Rotation**, **Start Angle** and **End Angle** in radians: 0 points right, and a larger angle turns towards up. The arc runs anticlockwise from its start angle to its end angle, or the other way round with **Clockwise** on.

## Notes

- Scene Layers only.
- Drawing made by scripts is not saved with the Scene Layer.
- Limits per painter: 16,384 drawing commands, 8,192 segments in one path, 65,536 segments in all its commands and 32 nested masks. Calls over a limit return false and leave the existing drawing alone.
- The surface does not react to clicks on its own. Add a [2D Button](2d-button.md) or [2D Focus Target](2d-focus-target.md) for interaction.
- Placed in a container whose slot sets its size (a **Fill** alignment, a cell smaller than it, or anchors that stretch it), it draws at that size, but scripts, tweens and Timeline tracks read and write its **Width** and **Height** as you set them, so reading one and setting it back changes nothing. A value a script sets is the new authored value, and the slot still decides the drawn size. [Get Canvas Position](../scripting/class/get-canvas-position.md) reads where and how large layout drew a top-level actor.

## Related

- [Scene Layers](../scenes/scene-layers.md)
- [2D Texture](2d-texture.md)
