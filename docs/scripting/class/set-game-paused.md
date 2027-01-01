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
  - every actor in a Scene Layer that has **Tick on Pause**, and that layer's Scene Layer Script and [Timeline Clips](../../scenes/timeline.md), so a pause menu can slide in;
  - the Game Instance, when its class has **Tick on Pause** in **Game Instance Defaults**, or sets `this.tickOnPause` in its code.
- Those keep their Event Tick, input events, [**Delay**](delay.md) nodes and tweens, and their animations, sounds and the Timeline Clips they created keep playing. Everything else holds where it is: other actors with their animations, the Scene's Timeline Clips, Game and Scene Subsystems, physics, all behaviour trees, navigation, particles, letter effects and other sounds.
- [Movement](../../components/movement.md) moves its actor in physics steps, which a pause stops. So a character that ticks on pause can turn and animate, but stays where it is.
- Every key, button and stick held as the pause begins runs **Released** once in the objects that the pause stops, and each finger a cancelled [**Event On Touch Ended**](event-on-touch-ended.md), so what a graph started in **Started** ends. An input still held when the game resumes, pressed before the pause or during it, does nothing there until it is let go and pressed again.
- A mouse [locked to the view](../../input/index.md#mouse-lock) stays locked, so what ticks on pause can still look around. Show the menu's cursor with [**Show Cursor**](show-cursor.md), which lets the mouse go.
- Taps, clicks and other UI events still reach every actor, so a pause menu button can resume the game.
- [**Get Game Time in Seconds**](get-game-time-in-seconds.md) stops while the game is paused. [**Get Real Time in Seconds**](get-real-time-in-seconds.md) keeps counting.
- [**Change Scene**](change-scene.md) ends the pause: the new Scene runs. While its files load, the current Scene stays paused. A level that [streams in or out](../../scenes/streaming.md) leaves the pause as it is.
- This is separate from the editor's **Pause** button, which stops everything.
