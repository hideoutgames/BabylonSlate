---
node: input.setMouseLock
---

# Set Mouse Lock

Locks the mouse to the game view while the cursor is hidden, or keeps it free.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Enabled | Bool | On asks for the lock: at once where the browser allows it, or else at the next press on the view. Off lets a locked mouse go and keeps it free. |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- A game whose Input Axes have a **Mouse Axis** control needs no node: the mouse [locks](../../input/index.md#mouse-lock) at the first press on the view. Use this one to lock without waiting for that press, in a game without such a control, or to keep the mouse free in one that hides the cursor, for example because it draws its own.
- Browsers lock the mouse only as an answer to the player. Turned on just after a press or a key, such as from a **Start** button's **On Click**, it locks at once; otherwise the next press on the view locks it. After <kbd>Esc</kbd> the player has to press again.
- The mouse stays free while the cursor shows, while the [input mode](set-input-mode.md) is **Layers Only** and while Play is paused, and locks when they end. Call [**Hide Cursor**](hide-cursor.md) too if the cursor shows.
- [**Set Game Paused**](set-game-paused.md) does not let the mouse go. A pause menu that needs it calls [**Show Cursor**](show-cursor.md).
- **Mouse X** and **Mouse Y** keep reporting the mouse's movement over the view while it is not locked.
- The choice lasts for the whole Play session: [**Change Scene**](change-scene.md) keeps it.
- [**Is Mouse Locked**](is-mouse-locked.md) reads whether the mouse is locked now. Phones and tablets do not lock it.
