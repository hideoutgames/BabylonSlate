---
component: 2DSliderComponent
---

# 2D Slider

A draggable handle that picks a number between Min and Max.

## Add it

Select an actor in a Scene Layer, then choose **Add Component > Form Controls > 2D Slider**. You can also place a ready-made actor from **Place Actors > Form Controls > 2D Slider**.

## Settings

| Setting | Description |
| --- | --- |
| Enabled | Off, the control takes no input. It keeps its place, shows its **Disabled Material** where it has one, and still stops taps from reaching what is behind it; inside a [2D Button](2d-button.md), a tap on it goes to the button. Default on. |
| Width, Height | Size of the control in pixels. Default 400 by 60. |
| Min, Max | The range. Default 0 to 1. Both keep the numbers you set; while Min is above Max, the range runs from Max to Min. Their variables are **Minimum** and **Maximum**. |
| Step | Snaps the value to multiples of this amount from Min. 0 allows any value. Default 0.01. |
| Value | The current value, kept inside the range. Default is Min. |
| Orientation | Horizontal or Vertical. A vertical slider rises upward. Default Horizontal. |
| Opacity | Fades the whole control and what it holds, from 0 to 1. Default 1 ([Opacity](../scenes/scene-layers.md#opacity)). |
| Tint | Color and alpha multiplied into every part. Default white. |
| Background, Track, Fill and Thumb Material | Replace the default look of the body, the rail, the filled part and the handle. A [User Interface](../graphics/materials.md#user-interface-materials) Material or an Instance of one. Materials of other domains are not listed, and are not drawn if a script sets one. |
| Background, Track, Fill and Thumb Texture | The same, using a Texture. A Material wins when both are set. |
| Disabled Material | Drawn in place of the background while **Enabled** is off, or **Is Enabled** of a [2D Button](2d-button.md) that holds it: a [User Interface](../graphics/materials.md#user-interface-materials) Material or an Instance of one, for example a gray one. Empty (the default), nothing about the look changes. The rail, the filled part and the thumb keep their looks. |
| Focus Enabled, Initial Focus, Focus Up, Focus Down, Focus Left, Focus Right | Keyboard and gamepad focus. See [Scene Layers](../scenes/scene-layers.md). |

## Notes

- Scene Layers only.
- Players drag anywhere on the control. The handle stays inside the track at Min and Max. The drag continues when the pointer leaves it.
- With focus, left and right on the keyboard or a gamepad move the value by one Step (or 1/100 of the range when Step is 0), and up and down move the focus. On a **Vertical** slider, up and down move the value, and left and right the focus. A focus neighbor set for a direction that moves the value is not used.
- <kbd>Home</kbd> and <kbd>End</kbd> jump to Min and Max.
- Read and write the value from a graph with the **Value** variable, **Set Value** and **Increment**. **Increment** adds a number of Steps; when Step is 0 each counts as 1, not as the 1/100 of the range a key moves by.
- [Event On Value Changed](../scripting/class/event-on-value-changed.md) runs each time the value changes, including while dragging.
- Fade or tint it with [Tween 2D Opacity](../scripting/class/tween-2d-opacity.md) and [Tween 2D Tint](../scripting/class/tween-2d-tint.md).
- Placed in a container whose slot sets its size (a **Fill** alignment, a cell smaller than it, or anchors that stretch it), it draws at that size, but scripts, tweens and Timeline tracks read and write its **Width** and **Height** as you set them, so reading one and setting it back changes nothing. A value a script sets is the new authored value, and the slot still decides the drawn size. [Get Canvas Position](../scripting/class/get-canvas-position.md) reads where and how large layout drew a top-level actor.

## Related

- [Scene Layers](../scenes/scene-layers.md)
- [2D Range Slider](2d-range-slider.md)
- [2D Progress Bar](2d-progress-bar.md)
