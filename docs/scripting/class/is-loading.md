---
node: saveGame.isLoading
---

# Is Loading

Runs **True** while the game loads a save or a streamed Scene gets its kept state back, and **False** at any other time.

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
- **True** runs while [**Load Game**](load-game.md) restores the save and runs the events that follow from it: [**Event On Game Loaded**](event-on-game-loaded.md), and the [**Event Begin Play**](event-begin-play.md) of what the load makes: the actors of the save that were not there ([Begin Play after a load](../save-games.md#begin-play-after-a-load)), the items of a [2D Virtualized List](../../components/2d-virtualized-list.md), and the content of a [Layer Component](../../components/layer-component.md). The content that the load replaces there runs its [**Event On Actor Destroyed**](event-on-actor-destroyed.md) with **True** as well.
- **True** also runs in a streamed Scene with [Persistent State](../../scenes/streaming.md#keep-a-scene-as-it-was) that loads again: in the **Event Begin Play** and the [**Event On State Restored**](event-on-state-restored.md) of its own actors, components and Scene Script. Everywhere else in the game it is **False** at that moment.
- **False** runs when the game starts, after [**Change Scene**](change-scene.md), in a level that streams in fresh, and for an actor that a script spawns, also from **Event On Game Loaded**.
- A graph that waits goes on after the load. Past a [**Delay**](delay.md) or another node that waits, **False** runs. **Completed** of **Load Game** comes after the load as well.
- When a new session loads a save, the placed actors have begun play before the load, so **False** has run in them, and they do not begin again. What they spawned with a [Save Game](../../components/save-game.md) component is replaced by what the save holds.
- In code, use `Engine.SaveGame.isLoading()`.
