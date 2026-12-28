---
node: input.isMouseLocked
---

# Is Mouse Locked

Returns whether the mouse is locked to the game view now.

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Locked | Bool | True from the tick after the browser locks the mouse until the tick after it lets it go. |

## Notes

- The mouse [locks](../../input/index.md#mouse-lock) at a press on the game view while the cursor is hidden, in a game with a **Mouse Axis** control. The player lets it go with **Escape**.
- Browsers usually keep that **Escape** from the game. To open a pause menu with it, remember this value each tick and open the menu when it goes from true to false.
- To ask the player to click, show a message while it is false. On a phone or tablet it stays false, so ask only where [**Is Touch Device**](is-touch-device.md) is false.
- It reads the same in every [input mode](set-input-mode.md).
