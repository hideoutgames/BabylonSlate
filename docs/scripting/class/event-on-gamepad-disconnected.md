---
node: input.onGamepadDisconnected
---

# Event On Gamepad Disconnected

Runs when a gamepad disconnects, with its index.

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |
| Index | Int |

## Notes

- **Index** starts at 0, so index 0 is Gamepad 1.
- Runs once for each disconnect.
- For a gamepad that goes while a Scene loads, it runs in that Scene's first frame. The Game Instance, its subsystems and a Scene Layer that already runs hear it at once.
- While [**Set Input Mode**](set-input-mode.md) gives input to Scene Layers only, it runs only for them. The rest of the game hears, once input comes back, about each gamepad it had seen that is gone by then.
- Only in event graphs of classes that support [**Event Tick**](event-tick.md), not in functions or Animation Graphs.
