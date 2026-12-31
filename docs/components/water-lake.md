---
component: WaterLakeComponent
---

# Water Lake

A bounded oval of water with gentle waves.

## Add it

Select an actor, then choose **Add Component > Water > Water Lake**. You can also place a ready-made actor from **Place Actors > Water > Water Lake**. Placing a Water asset from the **Place Actors** list creates a lake that already uses it.

## Settings

| Setting | Description |
| --- | --- |
| Water | The [Water](../assets/water.md) asset that sets the look and waves. Empty draws the default water in the project's [Water Style](../graphics/water.md#water-style). |
| Enabled | Draws the water and includes it in water queries and buoyancy. Default on. |
| Width | Size along local X, in centimetres, 10 to 1,000,000. Default 3,000. |
| Length | Size along local Z, 10 to 1,000,000. Default 3,000. |
| Depth | Depth of the water below the surface, in centimetres, 1 to 1,000,000. Default 500. |
| Wave Scale | Multiplies the asset's waves, 0 to 10. Default 0.35. |
| Flow Speed | Speed of the current, in centimetres per second, -10,000 to 10,000. Default 0. |
| Flow Direction | Direction of the current, in degrees: 0 flows along the actor's X axis and 90 along its Z axis. Default 0. |
| Surface Resolution | Mesh detail, 8 to 128. Default 48. |

## Notes

- World scenes only.
- The edge of the water is an oval set by Width and Length.
- Select the actor to show handles you drag to change Width, Length and Depth. If the actor has several shapes, choose **Edit in Viewport** on the component to pick the one to edit.
- Water bodies that are close together merge into one surface. See Water Blend Distance in [Water](../graphics/water.md).
- To float an object on it, add [Water Buoyancy](water-buoyancy.md).

## Related

- [Water](../graphics/water.md)
- [Water River](water-river.md)
