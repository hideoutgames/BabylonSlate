---
node: scene-layer.getSceneLayerZOrder
---

# Get Scene Layer Z-Order

Returns a Scene Layer's order among the layers on screen: higher draws on top.

## Inputs

| Pin | Type |
| --- | --- |
| Layer | SceneLayer Reference |

## Outputs

| Pin | Type |
| --- | --- |
| Z-Order | Integer |

## Notes

- The Z-Order the layer was shown with (in **Scene Settings** or by [Create Scene Layer](create-scene-layer.md)), or the last one [Set Scene Layer Z-Order](set-scene-layer-z-order.md) gave it.
- Returns 0 once the layer has been removed, and logs an error, as any node given a destroyed object does. A **Layer** wired to an empty reference logs an error too.
