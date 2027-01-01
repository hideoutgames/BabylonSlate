---
node: saveGame.isLoading
---

# Is Loading

Runs **True** while the game loads a save or a streamed Scene restores its kept state, and **False** at any other time.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Exec | Exec |  |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| False | Exec | The ordinary way: nothing is being restored. |
| True | Exec | The game is being restored right now. |

## Notes

- Use it to skip what was done before the game was saved, such as spawning another actor ([Actors that spawn others](../save-games.md#actors-that-spawn-others)).
- **True** runs while [**Load Game**](load-game.md) restores the save and runs the events that follow from it: [**Event On Game Loaded**](event-on-game-loaded.md), and the [**Event Begin Play**](event-begin-play.md) of what the load makes new, such as the items of a [2D Virtualized List](../../components/2d-virtualized-list.md) and the content of a [Layer Component](../../components/layer-component.md). The content that the load replaces there runs its [**Event On Actor Destroyed**](event-on-actor-destroyed.md) with **True** as well.
- **False** runs when the game starts, after [**Change Scene**](change-scene.md), in a level that streams in, and for an actor that a script spawns, also from **Event On Game Loaded**.
- A streamed Scene that restores its kept state is the second case. It comes with **Persistent State**, a setting of the [Scene Streaming](../../scenes/streaming.md) component that Haptic does not have yet. Until then a level that streams in always runs **False**.
- A graph that waits goes on after the load. Past a [**Delay**](delay.md) or another node that waits, **False** runs. **Completed** of **Load Game** comes after the load as well.
- The actors of the save do not run **Event Begin Play** again. When a new session loads a save, the placed actors have begun play before the load, so **False** has run in them. What they spawned with a [Save Game](../../components/save-game.md) component is replaced by what the save holds.
- In code, use `Engine.SaveGame.isLoading()`.
