---
node: saveGame.saveGame
---

# Save Game

Writes the current save data to a slot.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Exec | Exec |  |
| Slot | String | Names the save slot, such as a manual save. Empty uses the project's default slot. |
| Profile | String | Names the player profile, such as one per character. Empty uses the project's default profile. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Completed | Exec |  |
| Failed | Exec |  |
| Error | String | Why the node failed; empty on success. |
| Error Code | String | Empty on success; otherwise missing, corrupt, incompatible, storage-full, unavailable, invalid or apply-failed. |
| Save | SaveGameInfo | Details of the save that was written: its slot, profile, sequence number and time. |

## Notes

- Waits until it finishes, then runs **Completed** or **Failed**; a failed save keeps the last valid save.
- Empty **Slot** and **Profile** use the project defaults.
- Saves the field values as they are when the node runs, even though the write finishes later: a Set Save after it, in the same frame or from **Completed**, goes into the next save. When several saves run in one frame, each keeps its own values, and they are written in the order they ran.
- A slot holding a save this build cannot load (`incompatible`) is not overwritten: the save fails with `incompatible` until you delete it with [**Delete Save**](delete-save.md).
- Actors with a Save Game component also save the state selected on it, as it is at the end of the frame.
- Latent: the node finishes later without pausing the rest of the game.
- If the object that ran the node is destroyed before it finishes, the operation still completes but neither **Completed** nor **Failed** runs.
