---
component: 2DScaleBoxComponent
---

# 2D Scale Box

Scales its content to fit or fill its area.

## Add it

Select an actor in a Scene Layer, then choose **Add Component > Layout > 2D Scale Box**. You can also place a ready-made actor from **Place Actors > Layout > 2D Scale Box**.

The box arranges its actor's child actors and any components attached beneath it, all in the same area.

## Settings

| Setting | Description |
| --- | --- |
| Width Mode, Height Mode | Fixed uses Width or Height. Content takes the size of the content. Default Fixed. To fill its parent, set **Fill** in the box's own Slot rows. |
| Width, Height | Size of the box in pixels. Shown when the mode is Fixed. Default 400. |
| Content Padding | Space between the box edge and its children, in pixels. Default 0. |
| Stretch | How the content is scaled. Default **Scale to Fit**. See the table below. |
| Stretch Direction | **Both**, **Down Only** or **Up Only**: whether the content may grow, shrink, or both. Default Both. |
| User Specified Scale | The scale used when Stretch is **User Specified**. Default 1. |
| Clipping | **Inherit**, **Allow Overflow** or **Clip**: whether content that runs past the box is drawn there. Default Inherit ([Clipping](../scenes/scene-layers.md#clipping)). |
| Opacity | Fades the box and everything it holds, from 0 (invisible) to 1 (default): each element inside draws at its own Opacity times this ([Opacity](../scenes/scene-layers.md#opacity)). |

| Stretch | Effect |
| --- | --- |
| None | The content keeps its size. |
| Fill | Stretches the content to the box on each axis, so its proportions can change. |
| Scale to Fit | Scales the content evenly until it fits inside the box. |
| Scale to Fit X | Scales the content evenly to the box's width. |
| Scale to Fit Y | Scales the content evenly to the box's height. |
| Scale to Fill | Scales the content evenly until it covers the box; the rest overflows. |
| User Specified | Scales the content by User Specified Scale. |

## Notes

- Scene Layers only.
- The content is laid out at its own size first, then drawn scaled: text keeps its line breaks, and taps, focus and the viewport outline follow what is drawn.
- A 2D Panel inside scales its corners with the content.
- Each child is centred by default; its Slot rows set its alignment and Padding ([Elements inside elements](../scenes/scene-layers.md#elements-inside-elements)).

## Related

- [Scene Layers](../scenes/scene-layers.md)
- [2D Size Box](2d-size-box.md)
- [2D Overlay Box](2d-overlay-box.md)
