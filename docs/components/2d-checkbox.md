---
component: 2DCheckboxComponent
---

# 2D Checkbox

A box the player taps to switch a checked state on or off.

## Add it

Select an actor in a Scene Layer, then choose **Add Component > Form Controls > 2D Checkbox**. You can also place a ready-made actor from **Place Actors > Form Controls > 2D Checkbox**.

## Settings

| Setting | Description |
| --- | --- |
| Enabled | Off, the control takes no input. It keeps its place, shows its **Disabled Material** where it has one, and still stops taps from reaching what is behind it; inside a [2D Button](2d-button.md), a tap on it goes to the button. Default on. |
| Width, Height | Size of the box in pixels. Default 60 by 60. |
| Checked | Whether the box is checked. Default off. |
| Opacity | Fades the whole control and what it holds, from 0 to 1. Default 1 ([Opacity](../scenes/scene-layers.md#opacity)). |
| Tint | Color and alpha multiplied into every part. Default white. |
| Background Material, Background Texture | Replace the default look of the box. A Texture, or a [User Interface](../graphics/materials.md#user-interface-materials) Material or an Instance of one. Materials of other domains are not listed, and are not drawn if a script sets one. A Material wins when both are set. |
| Disabled Material | Drawn in place of the background while **Enabled** is off, or **Is Enabled** of a [2D Button](2d-button.md) that holds it: a [User Interface](../graphics/materials.md#user-interface-materials) Material or an Instance of one, for example a gray one. Empty (the default), nothing about the look changes. |
| Indicator Material, Indicator Texture | Replace the mark shown while the box is checked. |
| Focus Enabled, Initial Focus, Focus Up, Focus Down, Focus Left, Focus Right | Keyboard and gamepad focus. See [Scene Layers](../scenes/scene-layers.md). |

## Notes

- Scene Layers only.
- With focus, <kbd>Space</kbd> or <kbd>Enter</kbd> toggles it, once per press however long the key is held.
- Read and write the state from a graph with the **Checked** variable and **Set Checked**.
- [Event On Checked Changed](../scripting/class/event-on-checked-changed.md) runs when the state changes, whether the player or **Set Checked** changed it.
- To pick one option from several, use a [2D Radio Button](2d-radio-button.md). For a switch, use a [2D Toggle](2d-toggle.md).
- Placed in a container whose slot sets its size (a **Fill** alignment, a cell smaller than it, or anchors that stretch it), it draws at that size, but scripts, tweens and Timeline tracks read and write its **Width** and **Height** as you set them, so reading one and setting it back changes nothing. A value a script sets is the new authored value, and the slot still decides the drawn size. [Get Canvas Position](../scripting/class/get-canvas-position.md) reads where and how large layout drew a top-level actor.

## Related

- [Scene Layers](../scenes/scene-layers.md)
- [2D Radio Button](2d-radio-button.md)
- [2D Toggle](2d-toggle.md)
