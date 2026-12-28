---
node: render-target.getTextureTarget
---

# Get Texture Render Target

Returns the Render Target that a Render Target Texture displays.

## Inputs

| Pin | Type |
| --- | --- |
| Texture | RenderTargetTexture Asset |

## Outputs

| Pin | Type |
| --- | --- |
| Render Target | RenderTarget Asset |

## Notes

- A texture picked on the node, or held in a **Hard (Load With Owner)** variable, loads with the object that runs this node, so the answer is ready at once.
- Returns none when the texture has no Render Target assigned, and for one from a **Soft (Load on Demand)** variable that is not loaded. Load it with [Load Asset (Async)](load-asset-async.md) first. See [Soft and Hard assets](../variables.md#soft-and-hard-assets).
