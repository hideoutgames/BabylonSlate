---
node: input.setInputMode
---

# Set Input Mode

Chooses whether the game, its Scene Layers or both receive pointer, key, touch and gamepad input.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Mode | Input Mode | **Scene & Layers** (the default), **Scene Only** or **Layers Only**. |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Modes

| Mode | What happens |
| --- | --- |
| **Scene & Layers** | Everything receives input, as at the start of Play. |
| **Scene Only** | Scene Layer controls take no taps, clicks, scrolling, keys or focus: buttons, form controls, scroll boxes, joysticks and focus navigation. They still draw. A focused control loses its focus, a button held down lets go without **On Click**, and a 2D Joystick reads centred. Scene Layer scripts keep receiving input as usual. |
| **Layers Only** | Only Scene Layers receive input: their controls, focus navigation and scripts. Everything else, such as the Scene's actors, the Scene script and the Game Instance, reads no input: input events do not run, and nodes such as [**Is Input Action Held**](is-input-action-held.md), [**Get Input Axis Value**](get-input-axis-value.md), [**Get Cursor Position**](get-cursor-position.md) and [**Get Touch Count**](get-touch-count.md) return their resting values. A press on a 2D Button is no longer also **Mouse Left** for the game. |

## Notes

- Takes effect from the next frame. [**Get Input Mode**](get-input-mode.md) reports the new mode at once.
- When **Layers Only** begins, an Input Action or Input Axis the game held runs its **Released** output once, and each finger on the screen ends for it with [**Event On Touch Ended**](event-on-touch-ended.md), **Cancelled** on. Keys, gamepad sticks, on-screen joysticks and [**Get Device Motion**](get-device-motion.md) read at rest from then on; **Available** still says whether the device has motion. When input comes back, motion follows the device again from its next sample: tilting is not a press, so it is not held back.
- When input comes back, whatever is held at that moment (a key, a mouse or gamepad button, a stick, a finger), pressed before the switch or while that side had no input, does not exist for that side until it is released: it gets no press, no hold and no release, and sees the control only from its next fresh press. Other controls work as usual meanwhile, so a fresh key moves an Input Axis even while the opposite key is still held from before. This applies to the game after **Layers Only**, and to Scene Layer controls and focus navigation after **Scene Only**.
- After **Scene Only**, no control has focus until a script calls **Set Focus** or the player presses one or <kbd>Tab</kbd>. A menu that was hidden meanwhile gives its **Initial Focus** again when it shows.
- A finger held across the switch starts nothing on the side that regains input: no touch event, tap, swipe, pinch, 2D Joystick, scroll or button press. A second finger put down meanwhile is the first and only finger that side sees, so it taps and touches as usual.
- While **Layers Only** lasts, [**Event On Gamepad Connected**](event-on-gamepad-connected.md) and [**Event On Gamepad Disconnected**](event-on-gamepad-disconnected.md) run only for Scene Layers. When the game gets input back, they run once for each gamepad whose connection changed meanwhile, as it stands then: a gamepad that connected and disconnected again reports nothing.
- **Layers Only** lets a [locked mouse](../../input/index.md#mouse-lock) go; the other modes let it lock.
- The mode lasts for the whole Play session: [**Change Scene**](change-scene.md) keeps it. Every Play session starts in **Scene & Layers**.
- The editor's own keys are not affected: **Escape** still stops Play, and the editor's toolbar and debugger keep working.
- A typical pause menu sets **Layers Only** when it opens and **Scene & Layers** when it closes.
