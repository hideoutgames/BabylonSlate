---
node: flow.forLoop
---

# For Loop

Runs Loop Body once for each integer from First Index to Last Index.

## Inputs

| Pin | Type |
| --- | --- |
| In | Exec |
| First Index | Int |
| Last Index | Int |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Loop Body | Exec |  |
| Index | Int | The number for the current pass. |
| Completed | Exec |  |

## Notes

- Both indices are included. If Last Index is lower than First Index, Loop Body does not run.
- **First Index** is read once, when the loop starts. **Last Index** is read again before every pass, so a value that Loop Body changes, such as the length of an array it removes items from, moves the end of the loop. To keep the end where it was, store the value in a variable first and connect that.
- Connect [**Break**](break.md) inside Loop Body to leave the loop early, after the pass that is running.
- **Completed** runs once after the final pass, or after a Break.
