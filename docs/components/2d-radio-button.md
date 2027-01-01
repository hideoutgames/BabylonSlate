---
component: 2DRadioButtonComponent
---

# 2D Radio Button

A round button that belongs to a group where only one button can be checked.

## Add it

Select an actor in a Scene Layer, then choose **Add Component > Form Controls > 2D Radio Button**. You can also place a ready-made actor from **Place Actors > Form Controls > 2D Radio Button**.

Add one radio button per choice and give them the same Group.

## Settings

| Setting | Description |
| --- | --- |
| Enabled | Off, the control takes no input. It keeps its place, shows its **Disabled Material** where it has one, and still stops taps from reaching what is behind it; inside a [2D Button](2d-button.md), a tap on it goes to the button. Default on. |
| Width, Height | Size of the button in pixels. Default 60 by 60. |
| Checked | Whether this button is the chosen one. Default off. |
| Group | The name of the group. Buttons with the same Group form one set. Default empty. |
| Opacity | Fades the whole control and what it holds, from 0 to 1. Default 1 ([Opacity](../scenes/scene-layers.md#opacity)). |
| Tint | Color and alpha multiplied into every part. Default white. |
| Background Material, Background Texture | Replace the default look of the button, a round disc. A Texture, or a [User Interface](../graphics/materials.md#user-interface-materials) Material or an Instance of one. Materials of other domains are not listed, and are not drawn if a script sets one. A Material wins when both are set. |
| Disabled Material | Drawn in place of the background while **Enabled** is off, or **Is Enabled** of a [2D Button](2d-button.md) that holds it: a [User Interface](../graphics/materials.md#user-interface-materials) Material or an Instance of one, for example a gray one. Empty (the default), nothing about the look changes. |
| Indicator Material, Indicator Texture | Replace the dot shown while the button is checked. |
| Focus Enabled, Initial Focus, Focus Up, Focus Down, Focus Left, Focus Right | Keyboard and gamepad focus. See [Scene Layers](../scenes/scene-layers.md). |

## Notes

- Scene Layers only.
- Checking a button unchecks the others with the same Group in the same Scene Layer. Buttons in different layers never affect each other.
- The group updates before any [Event On Checked Changed](../scripting/class/event-on-checked-changed.md) runs, so a handler always sees a single choice.
- Tapping a checked button leaves it checked. To clear it, check another button, or call **Set Checked** with false.
- If several buttons in a group start checked, only the first stays checked.
- With focus, <kbd>Space</kbd> or <kbd>Enter</kbd> checks it.
- Placed in a container whose slot sets its size (a **Fill** alignment, a cell smaller than it, or anchors that stretch it), it draws at that size, but scripts, tweens and Timeline tracks read and write its **Width** and **Height** as you set them, so reading one and setting it back changes nothing. A value a script sets is the new authored value, and the slot still decides the drawn size. [Get Canvas Position](../scripting/class/get-canvas-position.md) reads where and how large layout drew a top-level actor.

## Related

- [Scene Layers](../scenes/scene-layers.md)
- [2D Checkbox](2d-checkbox.md)
- [2D Toggle](2d-toggle.md)
