---
node: anim.rule.enterState
---

# Enter State

Decides whether the transition may enter its target state.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Value | Bool | True lets the transition enter the target state. Defaults to true. |

## Notes

- A transition fires only when both **Enter State** and [**Exit State**](exit-state.md) are true. An unconnected input uses its box, which is ticked until you clear it.
- A rule that fails with an error keeps its transition shut. The **Output Log** says so once, naming the two states.
- Found in transition rule graphs, which you open by double-tapping a transition's wire or with **Open Rule**. It cannot be deleted.
