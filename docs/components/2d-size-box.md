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
| Width Override, Height Override | The box's width or height in pixels, whatever its content asks for. Empty for none, the default. |
| Min Desired Width, Min Desired Height | The smallest width or height the box asks for, in pixels. Empty for none. |
| Max Desired Width, Max Desired Height | The largest width or height the box asks for, in pixels. Empty for none. |
| Min Aspect Ratio | The narrowest shape, as width ÷ height, its content may take: in a box narrower than this, the content's area is shortened to it. Empty for none, the default. |
| Max Aspect Ratio | The widest shape, as width ÷ height, its content may take: in a box wider than this, the content's area is narrowed to it. Empty for none, the default. |
| Content Padding | Space between the box edge and its children, in pixels. Default 0. |
| Clipping | **Inherit**, **Allow Overflow** or **Clip**: whether children that run past the box are drawn there. Default Inherit ([Clipping](../scenes/scene-layers.md#clipping)). |
| Opacity | Fades the box and everything it holds, from 0 (invisible) to 1 (default): each element inside draws at its own Opacity times this ([Opacity](../scenes/scene-layers.md#opacity)). |

## Notes

- Scene Layers only.
- Without an override, the box asks for its content's size plus Content Padding, held between its Min and Max. When Min is above Max, Min wins.
- An override wins over Min and Max. Leave a field empty to turn it off.
- The box has no Width or Height of its own. To make it fill its parent, set **Fill** in its own Slot rows; the overrides and limits only change the size it asks for.
- Use Max Desired Width to make a caption wrap: a text with **Auto Wrap Text** on wraps at the box's width.
- **Min Aspect Ratio** and **Max Aspect Ratio** never change the size the box asks for or gets. They only shrink the area its content is given inside it, on one side, so a Max Aspect Ratio of 1 in a wide box gives a square, centred by a Fill alignment, with empty space left and right. Each child's alignment then places it in the whole box.
- Scripts read and change every setting through its variable. A negative size, or an aspect ratio of 0 or less, turns it off.
- Each child fills the box by default; its Slot rows set its alignment and Padding ([Elements inside elements](../scenes/scene-layers.md#elements-inside-elements)).

## Related

- [Scene Layers](../scenes/scene-layers.md)
- [2D Scale Box](2d-scale-box.md)
- [2D Overlay Box](2d-overlay-box.md)
