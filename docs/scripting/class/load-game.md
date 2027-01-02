---
node: saveGame.loadGame
---

# Load Game

Restores the game from a saved slot.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Exec | Exec |  |
| Slot | String | Names the save slot. Empty uses the project's default slot. |
| Profile | String | Names the player profile. Empty uses the project's default profile. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Completed | Exec |  |
| Failed | Exec |  |
| Error | String | Why the node failed; empty on success. |
| Error Code | String | Empty on success; otherwise missing, corrupt, incompatible, storage-full, unavailable, invalid or apply-failed. |
| Save | SaveGameInfo | Details of the save that was loaded: its slot, profile, sequence number and time. |
| Actors Restored | Bool | True when the current Scene is the one the save was made in, so its saved actors were restored. False when they were skipped, or the node failed. |
| Saved Scene | Scene Asset | The Scene the save was made in, for Change Scene. None if the node fails. |

## Notes

- Waits until it finishes, then runs **Completed** or **Failed**; a failed load leaves the current game unchanged.
- A save made in another Scene still loads: its Save Game fields are restored, its saved actors are skipped, and the current Scene's actors stay as they are. To restore the actors, run [**Change Scene**](change-scene.md) with **Saved Scene** and load again once it has loaded ([Games with several levels](../save-games.md#games-with-several-levels)).
- The actors that it makes run their [**Event Begin Play**](event-begin-play.md), and the saved values are put back after it ([Begin Play after a load](../save-games.md#begin-play-after-a-load)).
- Streamed Scenes with **Persistent State** on come back as they were saved, and the game stands still until they have loaded. Then **Completed** runs ([Save streamed scenes](../save-games.md#save-streamed-scenes)).
- A slot with no save runs **Failed** with the error code missing.
- [**Event On Game Loaded**](event-on-game-loaded.md) runs on the Game Instance and Game Subsystems after the saved state is restored, also when the saved actors were skipped.
- Latent: the node finishes later without pausing the rest of the game.
- If the object that ran the node is destroyed before it finishes, the operation still completes but neither **Completed** nor **Failed** runs.
