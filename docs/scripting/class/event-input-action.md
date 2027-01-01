---
node: input.actionEvent
---

# Event Input Action

Runs when a chosen Input Action starts, stays held or is released.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Input Binding | InputBinding | Selects the Input Action to listen to. Pick it from the pin's dropdown or the Inspector (**None** clears it), or wire an Input Binding to use its Input field. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Started | Exec | Runs once when the action becomes active. |
| Held | Exec | Runs every tick while the action is active, including the tick it starts. Not for a tap shorter than a tick. |
| Released | Exec | Runs once when the action stops being active. |
| Value | Bool | True while the action is active: with **Started**, also for a tap shorter than a tick, and with **Held**. False with **Released**. Several bindings of one action combine. |
| Held Seconds | Float | Seconds the current hold has lasted. Zero on the first tick and while the action is inactive. |
| Last Held Seconds | Float | Length in seconds of the most recent hold that ended, from its **Started** to its **Released**. Zero after a tap shorter than a tick. |

## Settings

| Setting | Description |
| --- | --- |
| Input Action | The Input Action asset to listen to, the same choice as the **Input Binding** pin's dropdown. Lists only Input Action assets; ones that share a name show their folder. Hidden while **Input Binding** is wired. |

## Notes

- Choosing the Input Action renames the node to **Event** and the asset's name. With no Input Action chosen and nothing wired into **Input Binding**, the event never runs, and **Compiler Results** shows a warning.
- Each output runs on its own: a [Delay](delay.md) after **Started** never holds back **Held** or **Released**.
- Only in event graphs of classes that support [**Event Tick**](event-tick.md), not in functions or Animation Graphs.
- An action held as [**Set Game Paused**](set-game-paused.md) pauses the game for this object runs **Released** then, and none of the outputs run during the pause. One still held when the game resumes, pressed before the pause or during it, runs nothing until it is let go and pressed again.
- A tap that starts and ends between two ticks runs both **Started** and **Released**, and never **Held**.
- To read whether the action is held from another event or a function, use [Is Input Action Held](is-input-action-held.md).
- In a [Code](../code.md) class, `Engine.Input.bindAction` runs handlers at the same moments ([Input in code](../code.md#input-in-code)).
