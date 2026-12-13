---
node: input.get2DJoystickMovementVector
---

# Get 2D Joystick Movement Vector

Returns where a placed 2D Joystick's stick is pushed, read straight from its actor.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Target | Actor | The actor holding the 2D Joystick, such as the one a Scene Layer's **Get** node for the joystick returns. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Movement Vector 2D | Vector2 | The joystick's **Movement Vector 2D**: X right and Y up, each from -1 to 1. |

## Notes

- The same value as the [2D Joystick](../../components/2d-joystick.md)'s **Movement Vector 2D** variable in the same tick, without getting the component first.
- Reads the actor's first 2D Joystick. Returns (0, 0) when **Target** is empty or holds no 2D Joystick, and before the joystick's first tick.
