---
node: input.showCursor
---

# Show Cursor

Shows the mouse pointer over the game view. On touch, it draws a ring at the last touch point instead.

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
- Showing it lets a [locked mouse](../../input/index.md#mouse-lock) go; [**Hide Cursor**](hide-cursor.md) lets it lock again.
