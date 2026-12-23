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

## Notes

- Actors in the current Scene are removed and the new Scene loads in their place.
- What those actors spawn as they are removed, such as an explosion or loot from [**Event On Actor Destroyed**](event-on-actor-destroyed.md), is not created: **Spawn Actor** returns an empty reference there.
- The Game Instance carries over.
- Scene Layers made with [**Create Scene Layer**](create-scene-layer.md) stay too. A scene that creates its HUD in Event Begin Play adds another one each time you come back to it: remove the old one first with [**Remove Scene Layer**](remove-scene-layer.md) or [**Clear Scene Layer**](clear-scene-layer.md), or create it once in the Game Instance.
- Choosing the current Scene reloads it: you get a fresh copy as authored, and its Begin Play runs again.
- Running Change Scene again for the same Scene while it still loads keeps that load going, so it is safe to call on Tick. Asking for a different Scene switches to that one.
