---
node: flow.whileLoop
---

# While Loop

Repeats Loop Body for as long as Condition is true.

## Inputs

| Pin | Type |
| --- | --- |
| In | Exec |
| Condition | Bool |

## Outputs

| Pin | Type |
| --- | --- |
| Loop Body | Exec |
| Completed | Exec |

## Notes

- Condition is checked before every pass; when it is false, **Completed** runs.
- Connect [**Break**](break.md) inside Loop Body to leave early, after the pass that is running; **Completed** then runs. The editor warns when Condition is always true.
- With **Infinite Loop Detection** on in **Project Settings &gt; General**, a runaway loop ends the game in Play, a Preview Build and an export with **Bundle Debugger**; an export without it checks [only some loops](../../debugging/index.md#runaway-loops).
