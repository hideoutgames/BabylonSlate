---
component: 2DSafeAreaComponent
---

# 2D Safe Area

A box that keeps its content clear of device cut-outs and rounded corners, with optional extra insets.

## Add it

Select an actor in a Scene Layer, then choose **Add Component > Layout > 2D Safe Area**. You can also place a ready-made actor from **Place Actors > Layout > 2D Safe Area**.

Make the HUD elements children of this actor. To cover the whole layer, set Width and Height to the size of its canvas in pixels: 1920 × 1080 for a Fullscreen canvas at that design resolution ([Canvas size and scaling](../scenes/scene-layers.md#canvas-size-and-scaling)).

## Settings

| Setting | Description |
| --- | --- |
| Width Mode, Height Mode | Fixed uses Width or Height. Content fits the size of the largest child. Default Fixed. To fill its parent, set **Fill** in its own Slot rows. |
| Width, Height | Size of the box in pixels. Shown when the mode is Fixed. Default 400. |
| Content Padding | Space between the box edge and its children, in pixels. Default 0. |
| Use Safe Area | Turns the device's safe area on or off for the whole box. Default on. |
| Safe Left, Safe Right, Safe Top, Safe Bottom | Whether the device's safe area applies on each edge. Default on. |
| Inset | Extra space added on each edge (Left, Top, Right, Bottom), in pixels. Default 0. |
| Clipping | **Inherit**, **Allow Overflow** or **Clip**: whether children that run past the box are drawn there. Clip cuts them off at the box's rectangle. Default Inherit ([Clipping](../scenes/scene-layers.md#clipping)). |
| Opacity | Fades the safe area and everything it holds, from 0 (invisible) to 1 (default): each element inside draws at its own Opacity times this ([Opacity](../scenes/scene-layers.md#opacity)). |

## Notes

- Scene Layers only.
- The device's safe area covers notches, camera cut-outs, rounded corners and home indicators. It is added to the padding on each edge for which Safe Left, Right, Top or Bottom is on. On a layer that a [Layer Component](layer-component.md) shows in the world there is none, only the Inset values.
- The Inset values always apply. The editor's layer view shows only these. The device's safe area applies in Play and in exported games.
- Children share one area like those of a [2D Overlay Box](2d-overlay-box.md), but fill it by default; their Slot rows set their alignment and Padding ([Elements inside elements](../scenes/scene-layers.md#elements-inside-elements)).

## Related

- [Scene Layers](../scenes/scene-layers.md)
- [Scene Layer](../assets/scene-layer.md)
- [Canvas and anchors](../scenes/scene-layers.md#canvas-and-anchors)
