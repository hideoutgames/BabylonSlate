# Rebinding

Let players change their controls from a settings menu while the game runs.

Rebinding nodes change the player's copy of the bindings, never the Input assets. The changes last until the game stops, so save them yourself if they should carry over to the next session.

## Rebinding nodes

| Node | Use |
| --- | --- |
| [Get Input Bindings](../scripting/class/get-input-bindings.md) | Lists an input's current bindings, as an array of **Input Binding**, for a settings menu. |
| [Set Input Action Binding](../scripting/class/set-input-action-binding.md), [Set Input Axis Binding](../scripting/class/set-input-axis-binding.md) | Replaces the key of one binding and keeps its modifiers, direction and tuning. |
| [Add Input Action Binding](../scripting/class/add-input-action-binding.md), [Add Input Axis Binding](../scripting/class/add-input-axis-binding.md) | Adds a key, with optional **Binding Options** for modifiers and axis tuning. |
| [Remove Input Action Binding](../scripting/class/remove-input-action-binding.md), [Remove Input Axis Binding](../scripting/class/remove-input-axis-binding.md) | Removes a key from an input. |
| [Reset Input Bindings](../scripting/class/reset-input-bindings.md) | Restores one input to its authored bindings. |
| [Reset All Input Bindings](../scripting/class/reset-all-input-bindings.md) | Restores every input. |
| [Export Input Bindings](../scripting/class/export-input-bindings.md), [Import Input Bindings](../scripting/class/import-input-bindings.md) | Turn the player's changes into text and back, for saving. |

Keys are values of the **Key** enum: keyboard keys, five mouse buttons, the mouse's movement (**Mouse X** and **Mouse Y**), and the buttons, triggers and sticks of four gamepads. **None** binds nothing. Only an Input Axis takes the mouse's movement, and moving the mouse is no key press, so a "press a key" menu never picks it: offer it as a choice of its own.

In [Code](../scripting/code.md#input-in-code) these are functions of `Engine.Input`. Give the input by its reference (**Copy Asset Reference** in the **Content Browser**), or as `Engine.Assets.loadAsset` gives it:

```ts
Engine.Input.addInputActionBinding("assets/Jump.inputaction.hasset#4b1e…", "KeyE");
```

## Build a "press a key" menu

1. Call **Get Input Bindings** for the input and show one row per binding, using its **Label** and **Key**.
2. When the player picks a row, store that **Input Binding** in a variable and set a Bool such as Waiting to true.
3. Add [Event On Any Key Pressed](../scripting/class/event-on-any-key-pressed.md). Behind a [Branch](../scripting/class/branch.md) on Waiting, pass its **Key** and the stored binding to **Set Input Axis Binding** (or **Set Input Action Binding**).
4. When **Success** is true, set Waiting to false and refresh the menu.

Replacing W in a WASD binding keeps it on the Y direction with a positive value, so only the key changes.

A player who pulls a trigger there binds its button, which an Input Axis reads as 0 or 1. To keep how far it is pulled, offer **Left Trigger Axis** and **Right Trigger Axis** as rows of your own, whose **Key** you choose on the node.

::: warning
Rebinding does not pause gameplay input. While Waiting is true, your game should ignore the input it is about to rebind.
:::

## Keep the player's choices

1. After a change, call **Export Input Bindings** and store the text, for example in a [save game](../scripting/save-games.md).
2. At start, read the text back and pass it to **Import Input Bindings**. Changes to an action, axis or binding that an update of the game removed are skipped; the others apply.

The text holds only the changes, so later edits to your Input assets still reach players who never rebound those controls. Import checks the whole text first and changes nothing if it is not valid.

## Related

- [Input](index.md)
- [Input Action](../assets/input-action.md)
- [Input Axis](../assets/input-axis.md)
