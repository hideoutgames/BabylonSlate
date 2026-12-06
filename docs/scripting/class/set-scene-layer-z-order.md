---
node: scene-layer.setSceneLayerZOrder
---

# Set Scene Layer Z-Order

Moves a Scene Layer above or below the other layers on screen.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Layer | SceneLayer Reference | In a Scene Layer Script, wire **Self**; in a Scene Layer Actor Class, [Get Owning Scene Layer](get-owning-scene-layer.md). |
| Z Order | Integer | Any whole number. Higher draws on top. |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- From the next frame the layer draws, takes taps and owns keyboard and gamepad focus in its new place. See [Show a layer in the game](../../scenes/scene-layers.md#show-a-layer-in-the-game).
- Layers with the same Z-Order keep a fixed order of their own.
- Changes only this copy of the layer, not its asset or the Z-Order set in **Scene Settings**.
- Does nothing once the layer has been removed. If **Layer** is empty when the node runs, nothing happens and an error is logged.
