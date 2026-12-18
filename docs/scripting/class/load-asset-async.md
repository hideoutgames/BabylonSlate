---
node: assets.asyncLoad
---

# Load Asset (Async)

Loads an asset and its required dependencies in the background while gameplay continues.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Exec | Exec |  |
| Asset | Asset | With none chosen or connected, the node loads nothing and runs **Failed**, and **Compiler Results** shows a warning. |
| Priority | AssetLoadPriority | How urgent the load is: Low, Normal or High. Normal by default. |
| Session Wide | Boolean | When on, the load belongs to the session instead of the calling object. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Completed | Exec |  |
| Failed | Exec |  |
| Asset | Asset | The same asset that went in, so you can keep using it after the load. |
| Handle | String | Identifies this load. Use it with [**Get Load Handle State**](get-load-handle-state.md), [**Get Load Handle Progress**](get-load-handle-progress.md) and [**Release Load Handle**](release-load-handle.md). |
| Error | String | Why the load failed. Empty when it succeeded. |

## Notes

- Runs **Completed** when the asset is ready, or **Failed** with an **Error** if it cannot load.
- **Soft (Load On Demand)** references need this to be ready at once. **Hard (Load With Owner)** references, the default, already load with their owner, and so does every asset picked on a node's pin, this node's **Asset** included: wire a Soft variable to it to load on demand. A Soft asset set on a component, or used by Spawn Decal or Spawn Particles, also loads on its own and applies a little later ([Soft and Hard assets](../variables.md#soft-and-hard-assets)).
- An asset that is already loaded is not loaded again: the new handle holds it too and runs **Completed** a moment later, never in the same step.
- The load belongs to the calling object until you release it, that object is destroyed or Play stops.
- Latent: the node finishes later without pausing the rest of the game.
