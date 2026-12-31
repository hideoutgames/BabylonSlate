---
node: saveGame.registerActor
---

# Register Save Actor

Gives a spawned actor a persistent ID, so that loading a save restores the one your game spawned instead of replacing it.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Exec | Exec |  |
| Target | Actor Reference |  |
| Persistent ID | String | A stable ID for the actor. Set it before the first save; empty uses a generated ID that changes each session. |

## Outputs

| Pin | Type |
| --- | --- |
| Then | Exec |

## Notes

- A spawned actor with a [Save Game](../../components/save-game.md) component is saved without this node, and a load creates it again. Use the node for an actor your game spawns in every session: spawn it, register it with the same **Persistent ID**, and a load puts the saved state on it. Without an ID the load removes it and creates the saved one.
- The actor needs the Save Game component, which selects the state that is saved. Without one it is not saved, and with a **Persistent ID** set the node reports an error.
- Only actors in the main Scene can be registered, not those of a streamed Scene or a Scene Layer.
- Reports an error and ends the event, so the nodes after it do not run, if the actor is destroyed, another live actor has the same **Persistent ID**, or no default Save Game is set.
