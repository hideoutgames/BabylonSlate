---
node: system.quitGame
---

# Quit Game

Ends the game.

## Inputs

| Pin | Type |
| --- | --- |
| In | Exec |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- The game ends when the current frame finishes, so the nodes after it still run once.
- In the editor, Play, Simulate and Preview Build stop.
- In a desktop game (Windows, macOS, Linux), the game stops and its window closes, which quits the app.
- In an Android game, the game stops and the app closes, as when the player leaves it.
- In an iOS game, the game stops and the app stays open: iOS apps do not quit themselves, so the player leaves with the Home Screen gesture or button. Show your own end screen instead of relying on Quit Game.
- In a web game, the game stops and its page stays open: browsers do not let a page close its own tab.
- The same as the `quit` console command.
