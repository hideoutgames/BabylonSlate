---
node: scene.change
---

# Change Scene

Leaves the current Scene and loads another one.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Scene | Scene Asset | The Scene asset to load. Required: with none chosen, **Compiler Results** shows an error. A wired Scene that is None when the node runs changes nothing and is reported once in the **Output Log**. |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Settings

| Setting | Description |
| --- | --- |
| Preload Scene | On by default: the Scene picked on **Scene** is **Hard (Load With Owner)** and loads together with the Scene, Scene Layer or Class whose graph holds the node, as every pin's picked value does, so the change does not wait for its files. Off, the Scene is **Soft (Load on Demand)**: it ships with the game and loads only when the node runs. |

## Notes

- Turn **Preload Scene** off in a Scene that shows first, such as a logo or a title screen. With it on, that Scene appears only once the next Scene's files are loaded too.
- The current Scene stays, and keeps running, while the new Scene's files load. [**Get Scene Loading Progress**](get-scene-loading-progress.md) moves from the moment the node runs, so a Scene Layer created before the change can show it.
- Then the current Scene stops: its actors and the Scene Layers it opened with stop ticking and are removed, and the new Scene loads in their place. Their **Event On Actor Destroyed** still runs.
- What those actors spawn as they are removed, such as an explosion or loot from [**Event On Actor Destroyed**](event-on-actor-destroyed.md), is not created: **Spawn Actor** returns an empty reference there.
- The Game Instance carries over.
- The new Scene is not paused: a pause by [**Set Game Paused**](set-game-paused.md) ends as it takes the place of the current one, so a pause menu can lead straight to another Scene. To start the new Scene paused, pause the game in its **Event Begin Play**.
- The time dilation carries over. To start the new Scene at normal speed, run [**Set Time Dilation**](set-time-dilation.md) with 1.
- Each sound whose owner leaves with the Scene stops. One that the Game Instance, a Game Subsystem or a Scene Layer that stays was playing plays on: see [When the Scene changes](../../audio/index.md#when-the-scene-changes). What [Set Channel Volume](set-channel-volume.md) and [Set Global Volume](set-global-volume.md) set stays in the new Scene, until the game ends.
- Scene Layers made with [**Create Scene Layer**](create-scene-layer.md) stay too. A scene that creates its HUD in Event Begin Play adds another one each time you come back to it: remove the old one first with [**Remove Scene Layer**](remove-scene-layer.md) or [**Clear Scene Layer**](clear-scene-layer.md), or create it once in the Game Instance.
- Choosing the current Scene reloads it: you get a fresh copy as authored, and its Begin Play runs again.
- Running Change Scene again for the same Scene while it still loads keeps that load going, so it is safe to call on Tick. Asking for a different Scene switches to that one.
