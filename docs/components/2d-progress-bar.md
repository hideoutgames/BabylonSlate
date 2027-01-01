---
component: 2DProgressBarComponent
---

# 2D Progress Bar

A display-only bar that fills to show a value between Min and Max, such as health or loading progress.

## Add it

Select an actor in a Scene Layer, then choose **Add Component > Form Controls > 2D Progress Bar**. You can also place a ready-made actor from **Place Actors > Form Controls > 2D Progress Bar**.

## Settings

| Setting | Description |
| --- | --- |
| Enabled | Default on. The bar takes no input, so off only its **Disabled Material** shows, where it has one, and **Set Value** and its events still work. |
| Width, Height | Size of the bar in pixels. Default 400 by 60. |
| Min, Max | The range. Default 0 to 1. Both keep the numbers you set; while Min is above Max, the range runs from Max to Min. Their variables are **Minimum** and **Maximum**. |
| Step | Snaps the value to multiples of this amount from Min. 0, the default, is continuous. |
| Value | The current value, kept inside the range. Default is Min. |
| Orientation | Horizontal or Vertical. A vertical bar fills upward. Default Horizontal. |
| Opacity | Fades the whole control and what it holds, from 0 to 1. Default 1 ([Opacity](../scenes/scene-layers.md#opacity)). |
| Tint | Color and alpha multiplied into every part. Default white. |
| Background, Track and Fill Material | Replace the default look of the body, the rail and the filled part. A [User Interface](../graphics/materials.md#user-interface-materials) Material or an Instance of one. Materials of other domains are not listed, and are not drawn if a script sets one. |
| Background, Track and Fill Texture | The same, using a Texture. A Material wins when both are set. |
| Disabled Material | Drawn in place of the background while **Enabled** is off, or **Is Enabled** of a [2D Button](2d-button.md) that holds it: a [User Interface](../graphics/materials.md#user-interface-materials) Material or an Instance of one, for example a gray one. Empty (the default), nothing about the look changes. The rail and the filled part keep their looks. |

## Notes

- Scene Layers only.
- The bar does not react to taps or keys and cannot take focus.
- Drive it from a graph with the **Value** variable or **Set Value**.
- [Event On Value Changed](../scripting/class/event-on-value-changed.md) runs when the value changes.
- Placed in a container whose slot sets its size (a **Fill** alignment, a cell smaller than it, or anchors that stretch it), it draws at that size, but scripts, tweens and Timeline tracks read and write its **Width** and **Height** as you set them, so reading one and setting it back changes nothing. A value a script sets is the new authored value, and the slot still decides the drawn size. [Get Canvas Position](../scripting/class/get-canvas-position.md) reads where and how large layout drew a top-level actor.

## Related

- [Scene Layers](../scenes/scene-layers.md)
- [2D Slider](2d-slider.md)
