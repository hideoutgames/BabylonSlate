---
node: anim.rule.exitState
---

# Exit State

Decides whether the transition may leave its source state.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Value | Bool | True lets the transition leave the source state. Defaults to true. |

## Notes

- A transition fires only when both [**Enter State**](enter-state.md) and **Exit State** are true. An unconnected input uses its box, which is ticked until you clear it.
- For a one-way transition, this node is dimmed and always counts as true. A condition wired into it is ignored, and **Compiler Results** shows a warning: wire it into **Enter State** instead.
