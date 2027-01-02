---
asset: InputAxis
---

# Input Axis

A named analogue input, such as Move, Look or Throttle: a number from -1 to 1, or an X and Y pair. It can also read how far the mouse moved.

## Create

In the **Content Browser**, choose **New Asset > Input > Input Axis**.

## Editor

Double-tap the asset to open it. The window has **Bindings** and an **Inspector**.

- Set **Value** to **1D Number** or **2D X and Y**.
- **Add Control** adds a **Keyboard**, **Mouse Button**, **Gamepad Button**, **Gamepad Axis**, **Mouse Axis** or **Touch** control. Gamepad Axis controls are the two axes of each stick and, from 0 to 1, **Left Trigger Axis** and **Right Trigger Axis**. Mouse Axis controls are **Mouse X** and **Mouse Y**, [how far the mouse moved](../input/index.md#mouse-movement). Touch controls are the axes a [2D Joystick](../components/2d-joystick.md) drives: **Joystick X**, **Joystick Y**, **D-Pad X** and **D-Pad Y**, the [gestures](../input/index.md#gestures), such as **Pinch** and **Two-Finger Drag X**, and the device's [tilt](../input/index.md#motion): **Tilt X** and **Tilt Y**. **Add Preset** adds a set of controls in one step and keeps the **Value**: a 1D axis offers **A / D**, **Left / Right Arrows**, **Left Stick X** and **Mouse X**; a 2D axis offers **WASD**, **Arrow Keys**, **Left Stick**, **Right Stick** and **Mouse**. The mouse presets start with a **Scale** of 0.2.
- Select a control to edit it in the **Inspector**. Its duplicate button adds a copy with the same settings right after it, and its trash button removes it. The values of all active controls add up; a 1D axis is clamped to -1 to 1 and a 2D axis to a length of 1, with the mouse's movement added on top unclamped, so <kbd>W</kbd> and <kbd>D</kbd> together give X 0.71 and Y 0.71 ([How controls combine](../input/index.md#how-controls-combine)).

A **Mouse Axis** control reads pixels, not a deflection, so it is not part of that clamp: an axis with **Right Stick X** and **Mouse X** at a **Scale** of 0.2 reads 1 with the stick pushed fully right, and 9 in a tick the mouse also moves 40 pixels right. A stick is a rate and the mouse a movement, so give each its own axis unless you want exactly that sum.

## Settings

| Setting | Description |
| --- | --- |
| Shift Required, Control Required, Alt Required, Command / Windows Required | Keyboard controls only. The control counts only while that modifier is held. A control on the same key without it stands aside while it is held ([How controls combine](../input/index.md#how-controls-combine)). |
| Direction | 2D axes. Whether the control drives **X (Horizontal)** or **Y (Vertical)**. |
| Value When Held | Keyboard, Mouse Button and Gamepad Button controls. The value while held, such as -1 for left and 1 for right. |
| Scale | Gamepad Axis, Mouse Axis and Touch controls. Multiplies the value of the stick or trigger, or the pixels the mouse moved this tick. |
| Dead Zone | Gamepad Axis and Touch controls. Movements below this are ignored, and past it the value rises from 0. On a 2D axis, a stick bound with both its axes uses it on how far the stick is pushed in any direction. |
| Sensitivity | Gamepad Axis, Mouse Axis and Touch controls. An extra multiplier, useful for look controls. |
| Invert | Flips the sign. |

## Use it

In a graph, add the axis's **Event** node from the **Input** category of **Add Node**. Its **Value** pin returns a number, or a Vector2 for a 2D axis. See [Input](../input/index.md). In a Code class, use `Engine.Input.bindAxis` or `Engine.Input.getAxisValue` ([Input in code](../scripting/code.md#input-in-code)). A 2D Joystick's **Movement Vector 2D** has the same directions, so you can [add it to a WASD axis](../components/2d-joystick.md#combine-touch-and-keyboard).

## Related

- [Input](../input/index.md)
- [Input Action](input-action.md)
- [Event Input Axis](../scripting/class/event-input-axis.md)
- [Mouse look](../input/mouse-look.md)
- [Rebinding](../input/rebinding.md)
