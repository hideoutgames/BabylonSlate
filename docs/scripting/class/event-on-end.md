---
node: flow.event.end
---

# Event On End

Runs once when the Game Instance or a subsystem shuts down.

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- The Game Instance runs it when the game ends: when **Play** or a [Preview Build](../../publishing/preview-build.md) stops, or the game quits. It is followed by Game Subsystems in reverse order. A Scene Subsystem runs it when its scene is removed.
- Only in Game Instance, Game Subsystem and Scene Subsystem classes.
- Use [**Log**](log.md) to check what runs here: it reaches the **Output Log**. When the game stops, its screen and console are already closed, so a [**Print**](print.md) is not seen.
- [Save Game](save-game.md) works here when Play or a Preview Build stops, and when the game quits: it saves the actors as they were when the game stopped. **Completed** and **Failed** do not run, because the game has ended; a save that fails is reported in the **Output Log**. Closing the page or the app ends the game without running this event.
