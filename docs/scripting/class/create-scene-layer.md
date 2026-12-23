---
node: scene-layer.create
---

# Create Scene Layer

Creates a Scene Layer from an asset and waits until it is ready.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Asset | SceneLayer Asset | The Scene Layer asset to create. Required: with none chosen, **Compiler Results** shows an error. A wired Scene Layer asset that is None when the node runs creates nothing, leaves **Layer** None, goes on to **Then** and is reported once in the **Output Log**. |
| Z-Order | Int | Draw order between layers. A layer with a higher value draws on top of one with a lower value. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Out | Exec |  |
| Layer | SceneLayer Reference | The new Scene Layer, typed as the picked asset's own Scene Layer, which still connects to every Scene Layer input. Drag from it to get, set or call that layer's [Scene Layer Script](../scene-scripts.md#reach-a-scene-layer-script-from-another-graph) variables and functions without a [**Cast to**](cast-to.md). A connected **Asset** gives a plain Scene Layer. Pass it to [**Remove Scene Layer**](remove-scene-layer.md) or the post-processing nodes. |

## Notes

- The layer draws over the world. Waits until it has loaded and drawn once, and fails if that takes longer than 30 seconds. The game keeps running and drawing while it loads, and no loading screen shows.
- A layer created here stays when the Scene changes, until you remove it.
- Creating a layer takes several frames every time, even for a layer the game has shown before: its assets load again and its drawing is prepared again. For a menu or panel that opens often, create the layer once and show or hide its actors with [**Set Element Visibility**](set-element-visibility.md) instead of removing it and creating it again.
- If the layer is removed before it is ready, for example by one of its own actors in **Begin Play**, the node still finishes: **Layer** is then a reference that is no longer valid, and nothing is reported.
- [**Remove Scene Layer**](remove-scene-layer.md) on the layer a graph runs on does not stop that graph at once: its remaining nodes still run that frame, and it ends at its next waiting node.
- Latent: the node finishes later without pausing the rest of the game.
