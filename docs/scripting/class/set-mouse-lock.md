---
node: input.setMouseLock
---

# Set Mouse Lock

Chooses whether the mouse may lock to the game view while the cursor is hidden.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Enabled | Bool | On, as at the start of Play, a press on the view may lock the mouse. Off lets a locked mouse go and keeps it free. |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- Use it for a game that hides the cursor but wants the mouse free, such as one that draws its own cursor. A game that shows the cursor needs no node: a visible cursor is never locked.
- On does not lock by itself. The mouse locks at a press on the game view, only while the cursor is hidden and only in a game whose Input Axes have a **Mouse Axis** control ([Mouse lock](../../input/index.md#mouse-lock)).
- **Mouse X** and **Mouse Y** keep reporting the mouse's movement over the view while the lock is off.
- The choice lasts for the whole Play session: [**Change Scene**](change-scene.md) keeps it. Every Play session starts with the lock on.
- [**Is Mouse Locked**](is-mouse-locked.md) reads whether the mouse is locked now.
