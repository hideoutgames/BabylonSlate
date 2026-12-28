---
node: render-target.getMode
---

# Get Render Target Mode

Returns what a Render Target records: Scene Color, Depth Pass or World Normal.

## Inputs

| Pin | Type |
| --- | --- |
| Render Target | RenderTarget Asset |

## Outputs

| Pin | Type |
| --- | --- |
| Mode | RenderTargetMode |

## Notes

- A Render Target picked on the node, or held in a **Hard (Load With Owner)** variable, loads with the object that runs this node, so its mode is ready at once.
- A missing asset returns Scene Color, and so does one from a **Soft (Load on Demand)** variable that is not loaded. Load it with [Load Asset (Async)](load-asset-async.md) first. See [Soft and Hard assets](../variables.md#soft-and-hard-assets).
