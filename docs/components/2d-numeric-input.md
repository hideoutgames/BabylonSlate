---
component: 2DNumericInputComponent
---

# 2D Numeric Input

An editable number with plus and minus buttons.

## Add it

Select an actor in a Scene Layer, then choose **Add Component > Form Controls > 2D Numeric Input**. You can also place a ready-made actor from **Place Actors > Form Controls > 2D Numeric Input**.

## Settings

| Setting | Description |
| --- | --- |
| Enabled | Off, the control takes no input. It keeps its place, shows its **Disabled Material** where it has one, and still stops taps from reaching what is behind it; inside a [2D Button](2d-button.md), a tap on it goes to the button. Default on. |
| Width, Height | Size of the control in pixels. Default 400 by 60. |
| Min, Max | The range. Default 0 to 100. Both keep the numbers you set; while Min is above Max, the range runs from Max to Min. Their variables are **Minimum** and **Maximum**. |
| Step | Amount each plus or minus tap changes the value. Typed values snap to multiples of it from Min. 0 allows any typed value, and the buttons then change it by 1. Default 1. |
| Value | The current value, kept inside the range. Default is Min. |
| Read Only | The player can focus the control but not change the value. Default off. |
| Font Size | Size of the text in pixels, 0.1 or more. Default 32. |
| Text Color | Color of the text. Default white. |
| Opacity | Fades the whole control and what it holds, from 0 to 1. Default 1 ([Opacity](../scenes/scene-layers.md#opacity)). |
| Tint | Color and alpha multiplied into every part. Default white. |
| Background Material, Background Texture | Replace the default look of the control. A Texture, or a [User Interface](../graphics/materials.md#user-interface-materials) Material or an Instance of one. Materials of other domains are not listed, and are not drawn if a script sets one. A Material wins when both are set. |
| Disabled Material | Drawn in place of the background while **Enabled** is off, or **Is Enabled** of a [2D Button](2d-button.md) that holds it: a [User Interface](../graphics/materials.md#user-interface-materials) Material or an Instance of one, for example a gray one. Empty (the default), nothing about the look changes. |
| Indicator Material, Indicator Texture | Replace the caret and the selection highlight. |
| Focus Enabled, Initial Focus, Focus Up, Focus Down, Focus Left, Focus Right | Keyboard and gamepad focus. See [Scene Layers](../scenes/scene-layers.md). |

## Notes

- Scene Layers only.
- Tap the number to type a value. <kbd>Enter</kbd> confirms and <kbd>Escape</kbd> puts back the previous value. A comma counts as the decimal point. Text that is not a number is ignored. Touch devices open the decimal keyboard, or the whole one while Min is below 0, as an iPhone's has no minus key.
- With focus, <kbd>Enter</kbd>, <kbd>Space</kbd> or a gamepad's bottom face button starts typing too. On a gamepad the next press confirms it.
- Tap the + button at the upper right to add one Step, and the - button below it to subtract one.
- With focus, left and right on the keyboard or a gamepad change the value by one Step, and up and down move the focus. <kbd>Home</kbd> and <kbd>End</kbd> jump to Min and Max.
- A **Focus Left** or **Focus Right** neighbor is only used while the control is Read Only.
- Read and write the value from a graph with **Set Value** and **Increment**. **Increment** adds a number of Steps; when Step is 0 each counts as 1, as for the buttons, while an arrow key or a gamepad moves by 1/100 of the range.
- [Event On Value Changed](../scripting/class/event-on-value-changed.md) runs each time the value changes.
- Placed in a container whose slot sets its size (a **Fill** alignment, a cell smaller than it, or anchors that stretch it), it draws at that size, but scripts, tweens and Timeline tracks read and write its **Width** and **Height** as you set them, so reading one and setting it back changes nothing. A value a script sets is the new authored value, and the slot still decides the drawn size. [Get Canvas Position](../scripting/class/get-canvas-position.md) reads where and how large layout drew a top-level actor.

## Related

- [Scene Layers](../scenes/scene-layers.md)
- [2D Slider](2d-slider.md)
- [2D Text Input](2d-text-input.md)
