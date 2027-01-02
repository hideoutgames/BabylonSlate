---
node: input.onGamepadConnected
---

# Event On Gamepad Connected

Runs when a gamepad connects, with its index.

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |
| Index | Int |

## Notes

- **Index** starts at 0, so index 0 is Gamepad 1.
- Runs when the game first receives input from the gamepad, and again if it reconnects.
- For a gamepad that is there before the first Scene has loaded, or that connects while another one loads, it runs in that Scene's first frame. The Game Instance, its subsystems and a Scene Layer that already runs, such as a loading screen, hear it at once.
- Runs once per connection, for the objects that are in the game then. A Scene that [Change Scene](change-scene.md) opens, or an actor you spawn later, does not hear of the gamepads the game already knows: remember them in the [Game Instance](../game-instance.md).
- While [**Set Input Mode**](set-input-mode.md) gives input to Scene Layers only, it runs only for them. The rest of the game hears, once input comes back, about each gamepad still connected that it had not seen.
- Only in event graphs of classes that support [**Event Tick**](event-tick.md), not in functions or Animation Graphs.
