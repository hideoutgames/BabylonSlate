---
component: 2DTextInputComponent
---

# 2D Text Input

A single-line field the player types into.

## Add it

Select an actor in a Scene Layer, then choose **Add Component > Form Controls > 2D Text Input**. You can also place a ready-made actor from **Place Actors > Form Controls > 2D Text Input**.

## Settings

| Setting | Description |
| --- | --- |
| Enabled | Off, the control takes no input. It keeps its place, shows its **Disabled Material** where it has one, and still stops taps from reaching what is behind it; inside a [2D Button](2d-button.md), a tap on it goes to the button. Default on. |
| Width, Height | Size of the field in pixels. Default 400 by 60. |
| Text | The current text. Line breaks become spaces. |
| Placeholder | Shown while Text is empty and the field is not being edited. |
| Input Type | What the field accepts: **Text** (the default), **Number**, **Integer**, **Email**, **Password**, **URL** or **Phone**. See [Input types](#input-types). |
| Max Length | Most characters allowed. 0 means no limit. Default 0. Its variable is **Maximum Length**. |
| Read Only | The player can focus the field but not edit it. Default off. |
| Font Size | Size of the text in pixels, 0.1 or more. Default 32. |
| Text Color | Color of the text. Default white. |
| Opacity | Fades the whole control and what it holds, from 0 to 1. Default 1 ([Opacity](../scenes/scene-layers.md#opacity)). |
| Tint | Color and alpha multiplied into every part. Default white. |
| Background Material, Background Texture | Replace the default look of the field. A Texture, or a [User Interface](../graphics/materials.md#user-interface-materials) Material or an Instance of one. Materials of other domains are not listed, and are not drawn if a script sets one. A Material wins when both are set. |
| Disabled Material | Drawn in place of the background while **Enabled** is off, or **Is Enabled** of a [2D Button](2d-button.md) that holds it: a [User Interface](../graphics/materials.md#user-interface-materials) Material or an Instance of one, for example a gray one. Empty (the default), nothing about the look changes. |
| Indicator Material, Indicator Texture | Replace the caret and the selection highlight. |
| Focus Enabled, Initial Focus, Focus Up, Focus Down, Focus Left, Focus Right | Keyboard and gamepad focus. See [Scene Layers](../scenes/scene-layers.md). |

## Input types

The Input Type picks the on-screen keyboard on touch devices and the characters the field keeps. Characters that do not fit are dropped as they are typed, pasted or set from a graph.

| Input Type | Keyboard | Keeps |
| --- | --- | --- |
| Text | Standard | Everything. |
| Number | Decimal | Digits, a minus sign in front and one decimal point. A comma counts as the point. |
| Integer | Number pad | Digits and a minus sign in front. |
| Email | Email | Everything except spaces. |
| Password | Standard | Everything. The field shows a dot for each character. |
| URL | Web address | Everything except spaces. |
| Phone | Phone pad | Digits, spaces and `+ - ( )`. |

- The type only filters characters. It does not check that an email or a web address is complete.
- **Text** in a graph is always the real text, for a Password too.
- The number keyboards of an iPhone have no minus key. For numbers below 0 use a [2D Numeric Input](2d-numeric-input.md) with a Min below 0, which opens the whole keyboard.
- A Number is still text. For a value with a range and steps, use [2D Numeric Input](2d-numeric-input.md).

## Notes

- Scene Layers only.
- Tapping the field starts editing. On touch devices the on-screen keyboard opens, and input methods that compose text work as usual. Tap in the text to move the caret, or drag across it to select. Tapping outside the field confirms the edit, and so does leaving the game for another app or window.
- <kbd>Enter</kbd> confirms. <kbd>Escape</kbd> puts back the text from before the edit.
- With focus, <kbd>Enter</kbd>, <kbd>Space</kbd> or a gamepad's bottom face button starts editing with the text selected. On a gamepad the next press confirms it.
- Text that is wider than the field shrinks to fit.
- Change the text from a graph with **Set Text**. The field shows it at once, also while the player is typing, and typing goes on from the new text. <kbd>Escape</kbd> then puts that text back, unless the graph set it in answer to the typing.
- **Begin Editing** starts editing from a script, without a tap: the field takes focus and the caret sits at the end of the text, so a typing game can take letters as soon as a round starts. **Success** is false when the field cannot take focus (it is disabled or hidden, its **Focus Enabled** is off, or **Project Settings > Focus Navigation** is off), while a layer above holds anything that can take focus, in **Scene Only** ([Set Input Mode](../scripting/class/set-input-mode.md)), when the field is **Read Only**, and always in the content of a [Layer Component](layer-component.md). A tap can still edit a field that cannot take focus.
- **End Editing** confirms the edit as <kbd>Enter</kbd> does: the text is kept, [Event On Text Submitted](../scripting/class/event-on-text-submitted.md) runs, and a focused field keeps focus. It works on any field being edited, also one that cannot take focus, and does nothing on any other.
- In [Code](../scripting/code.md) they are the component's `beginEditing()`, which returns Success, and `endEditing()`.
- On phones and tablets the on-screen keyboard usually opens only in answer to a touch. Call **Begin Editing** from an event the player causes, such as [Event On Click](../scripting/class/event-on-click.md); called at other times, such as from Event Begin Play, the field is edited but the keyboard may stay closed until the player taps it.
- [Event On UI Text Changed](../scripting/class/event-on-ui-text-changed.md) runs as the text changes. [Event On Text Submitted](../scripting/class/event-on-text-submitted.md) runs when the player confirms it.
- Placed in a container whose slot sets its size (a **Fill** alignment, a cell smaller than it, or anchors that stretch it), it draws at that size, but scripts, tweens and Timeline tracks read and write its **Width** and **Height** as you set them, so reading one and setting it back changes nothing. A value a script sets is the new authored value, and the slot still decides the drawn size. [Get Canvas Position](../scripting/class/get-canvas-position.md) reads where and how large layout drew a top-level actor.

## Related

- [Scene Layers](../scenes/scene-layers.md)
- [2D Numeric Input](2d-numeric-input.md)
- [2D Text](2d-text.md)
