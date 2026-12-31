---
node: saveGame.registerActor
---

# Register Save Actor

Registers a spawned actor so its state is saved and restored with the game.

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

- Give it a **Persistent ID** that stays the same between sessions so the actor reconnects when the game loads.
- The actor needs a [Save Game](../../components/save-game.md) component, which selects the state that is saved. Without one it is not saved, and with a **Persistent ID** set the node reports an error.
- Only actors in the main Scene can be registered, not those of a streamed Scene or a Scene Layer.
- Reports an error and ends the event, so the nodes after it do not run, if the actor is destroyed, another live actor has the same **Persistent ID**, or no default Save Game is set.
