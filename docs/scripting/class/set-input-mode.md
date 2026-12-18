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
- When **Layers Only** begins, an Input Action or Input Axis the game held runs its **Released** output once, and each finger on the screen ends for it with [**Event On Touch Ended**](event-on-touch-ended.md), **Cancelled** on. Those fingers stay hidden from the game until they lift.
- When input comes back, whatever was still held at that moment (a key, a mouse button, a finger, an Input Action) is ignored until it is released: only a fresh press counts. This applies to the game after **Layers Only**, and to Scene Layer controls and focus navigation after **Scene Only**.
- The mode lasts for the whole Play session: [**Change Scene**](change-scene.md) keeps it. Every Play session starts in **Scene & Layers**.
- The editor's own keys are not affected: **Escape** still stops Play, and the editor's toolbar and debugger keep working.
- A typical pause menu sets **Layers Only** when it opens and **Scene & Layers** when it closes.
