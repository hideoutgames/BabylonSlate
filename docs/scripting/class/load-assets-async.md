---
node: assets.asyncLoadMany
---

# Load Assets (Async)

Loads several assets and their required dependencies as one request while gameplay continues.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Exec | Exec |  |
| Assets | Array of Asset |  |
| Priority | AssetLoadPriority | How urgent the load is: Low, Normal or High. Normal by default. |
| Session Wide | Boolean | When on, the load belongs to the session instead of the calling object. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Completed | Exec |  |
| Failed | Exec |  |
| Assets | Array of Asset | The same assets that went in, so you can keep using them after the load. |
| Handle | String | Identifies this load. Use it with [**Get Load Handle State**](get-load-handle-state.md), [**Get Load Handle Progress**](get-load-handle-progress.md) and [**Release Load Handle**](release-load-handle.md). |
| Error | String | Why the load failed. Empty when it succeeded. |

## Notes

- Runs **Completed** when every asset is ready; if any cannot load, it runs **Failed** with an **Error** and none stay loaded.
- **Soft (Load on Demand)** references need this. **Hard (Load With Owner)** references, the default, already load with their owner, and so does every asset picked on a node's pin, this node's **Assets** included: wire a Soft variable to it to load on demand.
- Assets that are already loaded, as the same list, are not loaded again: the new handle holds them too and runs **Completed** a moment later, never in the same step.
- The load belongs to the calling object until you release it, that object is destroyed or Play stops.
- Latent: the node finishes later without pausing the rest of the game.
