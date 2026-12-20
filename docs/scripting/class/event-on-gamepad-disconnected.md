---
node: input.onGamepadDisconnected
---

# Event On Gamepad Disconnected

Runs when a gamepad disconnects, with its index.

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |
| Index | Integer |

## Notes

- **Index** starts at 0, so index 0 is Gamepad 1.
- Runs once for each disconnect.
- While [**Set Input Mode**](set-input-mode.md) gives input to Scene Layers only, it runs only for them. The rest of the game hears, once input comes back, about each gamepad it had seen that is gone by then.
