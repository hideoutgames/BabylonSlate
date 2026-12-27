---
node: input.hideCursor
---

# Hide Cursor

Hides the mouse pointer over the game view, and on touch the ring at the last touch point.

## Inputs

| Pin | Type |
| --- | --- |
| In | Exec |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- Play starts with the cursor hidden.
- While it is hidden, a game with a **Mouse Axis** control [locks the mouse](../../input/index.md#mouse-lock) to its view at the next press on it. [**Set Mouse Lock**](set-mouse-lock.md) keeps it free, or asks for the lock at once.
