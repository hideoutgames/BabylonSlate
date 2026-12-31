---
node: input.setGamepadRumble
---

# Set Gamepad Rumble

Vibrates a gamepad for a set time.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Index | Int | Zero-based gamepad number, where 0 is Gamepad 1. |
| Intensity | Float | Strength from 0 (off) to 1 (full). Other values are clamped. |
| Duration | Float | How long to vibrate, in milliseconds, up to 5 seconds. |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- An intensity or duration of 0 stops the vibration.
- Browsers vibrate a gamepad for 5 seconds at most, so a longer duration counts as 5 seconds. To go on for longer, run the node again before it ends.
- Gamepads without vibration, and indexes that are negative or not whole numbers, are ignored.
- To vibrate the phone or tablet itself, use [Vibrate Device](vibrate-device.md).
