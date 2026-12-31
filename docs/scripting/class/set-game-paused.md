---
node: system.setGamePaused
---

# Set Game Paused

Pauses or resumes the game.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Paused | Bool | On to pause, off to resume. |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- Takes effect from the next frame. [**Is Game Paused**](is-game-paused.md) reports the new state at once.
- While the game is paused, only these keep running:
  - actors whose class has **Tick on Pause** in **Actor Defaults**, or sets [`this.tickOnPause`](../code.md#tick) in its code, with their components;
  - every actor in a Scene Layer that has **Tick on Pause**, and that layer's Scene Layer Script;
  - the Game Instance, when its class has **Tick on Pause** in **Game Instance Defaults**, or sets `this.tickOnPause` in its code.
- Those keep their Event Tick, input events, [**Delay**](delay.md) nodes and tweens, and their sounds keep playing. Everything else holds where it is: other actors, Game and Scene Subsystems, physics, animation, timelines, behaviour trees, navigation, particles, letter effects and other sounds.
- A key or button let go during the pause runs no **Released** in the objects that were paused: see [Event Input Action](event-input-action.md).
- A mouse [locked to the view](../../input/index.md#mouse-lock) stays locked, so what ticks on pause can still look around. Show the menu's cursor with [**Show Cursor**](show-cursor.md), which lets the mouse go.
- Taps, clicks and other UI events still reach every actor, so a pause menu button can resume the game.
- [**Get Game Time in Seconds**](get-game-time-in-seconds.md) stops while the game is paused. [**Get Real Time in Seconds**](get-real-time-in-seconds.md) keeps counting.
- This is separate from the editor's **Pause** button, which stops everything.
