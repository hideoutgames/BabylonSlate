---
component: 2DDropdownComponent
---

# 2D Dropdown

A button that opens a list of options and shows the one the player picks.

## Add it

Select an actor in a Scene Layer, then choose **Add Component > Form Controls > 2D Dropdown**. You can also place a ready-made actor from **Place Actors > Form Controls > 2D Dropdown**.

Among the settings, above **Placeholder**, the **Options** list holds the choices. Type a name and tap **Add Option**. Rows can be edited, reordered and removed.

## Settings

| Setting | Description |
| --- | --- |
| Enabled | Off, the control takes no input. It keeps its place, shows its **Disabled Material** where it has one, and still stops taps from reaching what is behind it; inside a [2D Button](2d-button.md), a tap on it goes to the button. Default on. |
| Width, Height | Size of the closed control, and of each row in the open list, in pixels. Default 400 by 60. |
| Placeholder | Shown while nothing is selected. |
| Selected Index | The chosen option, counting from 0. -1 selects nothing and shows the Placeholder. Default -1. |
| Font Size | Size of the text in pixels, 0.1 or more. Default 32. |
| Text Color | Color of the text. Default white. |
| Opacity | Fades the whole control and what it holds, from 0 to 1. Default 1 ([Opacity](../scenes/scene-layers.md#opacity)). |
| Tint | Color and alpha multiplied into every part. Default white. |
| Background Material, Background Texture | Replace the default look of the control and its rows. A Texture, or a [User Interface](../graphics/materials.md#user-interface-materials) Material or an Instance of one. Materials of other domains are not listed, and are not drawn if a script sets one. A Material wins when both are set. |
| Disabled Material | Drawn in place of the background while **Enabled** is off, or **Is Enabled** of a [2D Button](2d-button.md) that holds it: a [User Interface](../graphics/materials.md#user-interface-materials) Material or an Instance of one, for example a gray one. Empty (the default), nothing about the look changes. |
| Indicator Material, Indicator Texture | Replace the plus or minus sign at the right edge. |
| Focus Enabled, Initial Focus, Focus Up, Focus Down, Focus Left, Focus Right | Keyboard and gamepad focus. See [Scene Layers](../scenes/scene-layers.md). |

## Notes

- Scene Layers only.
- Tapping the control opens the list below it, with the selected option marked in blue. Tapping a row selects it and closes the list.
- Where the list does not fit below, it opens above if there is more room. A list too long for either shows as many options as fit, with a bar at its right edge: scroll it with the mouse wheel or by dragging it. It opens at the selected option and follows the selection.
- The open list shows whole over a [2D Scroll Box](2d-scroll-box.md) or a clipping container that holds the control. It closes when a Scroll Box that holds the control scrolls.
- Each option takes one line. Text too long for the control ends with an ellipsis (…), in the list and in the closed control.
- With focus, <kbd>Space</kbd>, <kbd>Enter</kbd> or the bottom face button of a gamepad (the project's **Activate Input**) opens and closes the list, once per press however long it is held. While the list is open, up and down on the keyboard or a gamepad change the selection. While it is closed, left and right on the keyboard or a gamepad change it, and up and down move the focus. The selection stops at the first and last option. <kbd>Home</kbd> and <kbd>End</kbd> pick the first and last option. <kbd>Escape</kbd> closes the list.
- Change the choice from a graph with **Set Selected Index**.
- [Event On Selection Changed](../scripting/class/event-on-selection-changed.md) gives you the index and the text of the chosen option.
- Placed in a container whose slot sets its size (a **Fill** alignment, a cell smaller than it, or anchors that stretch it), it draws at that size, but scripts, tweens and Timeline tracks read and write its **Width** and **Height** as you set them, so reading one and setting it back changes nothing. A value a script sets is the new authored value, and the slot still decides the drawn size. [Get Canvas Position](../scripting/class/get-canvas-position.md) reads where and how large layout drew a top-level actor.

## Related

- [Scene Layers](../scenes/scene-layers.md)
- [2D Radio Button](2d-radio-button.md)
