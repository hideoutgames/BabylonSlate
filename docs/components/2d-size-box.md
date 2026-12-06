---
component: 2DSizeBoxComponent
---

# 2D Size Box

Gives its content a set size, or limits the size its content asks for.

## Add it

Select an actor in a Scene Layer, then choose **Add Component > Layout > 2D Size Box**. You can also place a ready-made actor from **Place Actors > Layout > 2D Size Box**.

The box arranges its actor's child actors and any components attached beneath it, all in the same area.

## Settings

| Setting | Description |
| --- | --- |
| Width Override, Height Override | The box's width or height in layer units, whatever its content asks for. Empty for none, the default. |
| Min Desired Width, Min Desired Height | The smallest width or height the box asks for. Empty for none. |
| Max Desired Width, Max Desired Height | The largest width or height the box asks for. Empty for none. |
| Padding | Space between the box edge and its children, in layer units. |
| Clipping | **Inherit**, **Allow Overflow** or **Clip**: whether children that run past the box are drawn there. Default Inherit ([Clipping](../scenes/scene-layers.md#clipping)). |
| Opacity | Fades the box and everything it holds, from 0 (invisible) to 1 (default): each element inside draws at its own Opacity times this ([Opacity](../scenes/scene-layers.md#opacity)). |

## Notes

- Scene Layers only.
- Without an override, the box asks for its content's size plus Padding, held between its Min and Max. When Min is above Max, Min wins.
- An override wins over Min and Max. Leave a field empty to turn it off.
- The box has no Width or Height of its own. To make it fill its parent, set **Fill** in its own Slot rows; the overrides and limits only change the size it asks for.
- Use Max Desired Width to make a caption wrap: give the text a **Fill** horizontal alignment and it wraps at the box's width.
- Each child is centred by default; its Slot rows set its alignment and margins ([Elements inside elements](../scenes/scene-layers.md#elements-inside-elements)).

## Related

- [Scene Layers](../scenes/scene-layers.md)
- [2D Scale Box](2d-scale-box.md)
- [2D Overlay Box](2d-overlay-box.md)
