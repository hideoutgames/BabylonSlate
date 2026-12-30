---
node: input.getDeviceMotion
---

# Get Device Motion

Returns how the phone or tablet is tilted, moving and turning.

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Available | Bool | False until the device sends its first reading, and on devices without motion sensors. |
| Tilt | Vector2 | From -1 to 1. X is positive when the right side tips down, Y when the top edge tips away. 30° from the calibrated pose is a full 1. |
| Acceleration | Vector3 | How the device speeds up, in metres per second squared, without gravity. |
| Rotation Rate | Vector3 | How fast the device turns around each axis, in degrees per second. |

## Notes

- All values follow the screen: X points right, Y up and Z out of the screen, even when the game turns to landscape.
- Tilt starts from the device lying flat. Use [Calibrate Tilt](calibrate-tilt.md) to start from how the player holds it.
- Reading this node turns on the device's motion sensors. Some browsers, such as those on iPhone and iPad and recent Chrome, start them only at the player's next tap or key press, and may ask the player to allow motion then. **Available** stays off until that.
- Works in any graph of a Class, and reads this tick's motion.
- While [**Set Input Mode**](set-input-mode.md) gives input to Scene Layers only, everything outside them reads tilt, acceleration and rotation as zero; **Available** still says whether the device has motion. When input comes back, motion reads again from the device's next sample, about a frame later: tilt is not held back the way a held key or stick is.
