---
node: bt.task.wait
---

# Wait

Waits for a set time, then succeeds.

## Settings

| Setting | Default | Description |
| --- | --- | --- |
| Duration MS | 1000 | How long to wait, in milliseconds. |

## Notes

- The update the task starts in counts, so a Wait shorter than one update ends at once.
- The task stays running until the time has passed, and the timer restarts each time the task starts.
