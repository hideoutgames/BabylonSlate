---
asset: InputAction
---

# Input Action

A named on-or-off input, such as Jump, Interact or Fire, triggered by any of its controls.

## Create

In the **Content Browser**, choose **New Asset > Input > Input Action**.

## Editor

Double-tap the asset to open it. The window has **Bindings** and an **Inspector**.

- **Bindings** lists the action's controls. Tap **Add Control** and choose **Keyboard**, **Mouse Button**, **Gamepad Button**, **Gamepad Axis** or **Touch**. A Gamepad Axis control holds the action while the stick is pushed, or the trigger pulled, more than halfway; a Touch control while its [2D Joystick](../components/2d-joystick.md) axis is pushed more than halfway right or up, or in the frame of a [gesture](../input/index.md#gestures) such as a **Tap** or a **Swipe Up**, or of a [**Shake**](../input/index.md#motion). **Long Press** holds it until the finger lifts, and **Tilt X** or **Tilt Y** while the device is tilted more than 15° right or away. **Pinch**, **Two-Finger Rotate** and **Two-Finger Drag** change too little in a tick to trigger an action: bind them in an [Input Axis](input-axis.md).
- For a key, tap **Listen** and press the key you want. <kbd>Esc</kbd> cancels. A control on <kbd>Esc</kbd> works in packaged games and Preview Build only, since <kbd>Esc</kbd> stops **Play** and **Simulate** ([Stop with Esc](../debugging/index.md#stop-with-esc)).
- Select a control to edit it in the **Inspector**. Its duplicate button adds a copy with the same settings right after it, and its trash button removes it. Any control can trigger the action.

## Settings

| Setting | Description |
| --- | --- |
| Shift Required, Control Required, Alt Required, Command / Windows Required | Keyboard controls only. The control counts only while that modifier is held. A control on the same key without it stands aside while it is held: with Walk on <kbd>W</kbd> and Sprint on <kbd>Shift</kbd>+<kbd>W</kbd>, pressing <kbd>Shift</kbd> releases Walk and starts Sprint ([How controls combine](../input/index.md#how-controls-combine)). |

Controls are alternatives: holding any one keeps the action active.

## Use it

In a graph, add the action's **Event** node from the **Input** category of **Add Node**, such as **Event Jump**. Its **Started**, **Held** and **Released** pins run as the action begins, continues and ends. See [Input](../input/index.md). In a Code class, use `Engine.Input.bindAction` or `Engine.Input.getActionValue` ([Input in code](../scripting/code.md#input-in-code)).

## Related

- [Input](../input/index.md)
- [Input Axis](input-axis.md)
- [Event Input Action](../scripting/class/event-input-action.md)
- [Rebinding](../input/rebinding.md)
