---
node: system.isGamePaused
---

# Is Game Paused

Returns true while the game is paused.

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Paused | Bool | The state the last [**Set Game Paused**](set-game-paused.md) asked for, and false again once [**Change Scene**](change-scene.md) has ended a pause. |

## Notes

- Reports a change at once, even though the pause itself starts with the next frame.
- Pausing Play with the editor's **Pause** button does not change it.
