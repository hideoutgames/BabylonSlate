---
component: WaterPuddleComponent
---

# Water Puddle

A shallow oval of water with small ripples.

## Add it

Select an actor, then choose **Add Component > Water > Water Puddle**. You can also place a ready-made actor from **Place Actors > Water > Water Puddle**.

## Settings

| Setting | Description |
| --- | --- |
| Water | The [Water](../assets/water.md) asset that sets the look and waves. Empty draws the default water in the project's [Water Style](../graphics/water.md#water-style). |
| Enabled | Draws the water and includes it in water queries and buoyancy. Default on. |
| Width | Size along local X, in centimetres, 10 to 1,000,000. Default 300. |
| Length | Size along local Z, 10 to 1,000,000. Default 200. |
| Depth | Depth of the water below the surface, in centimetres, 1 to 1,000,000. Default 10. |
| Wave Scale | Multiplies the asset's waves, 0 to 10. Default 0.03. |
| Flow Speed | Speed of the current, in centimetres per second, -10,000 to 10,000. Default 0. |
| Flow Direction | Direction of the current, in degrees: 0 flows along the actor's X axis and 90 along its Z axis. Default 0. |
| Surface Resolution | Mesh detail, 8 to 128. Default 48. |

## Notes

- World scenes only.
- The edge of the water is an oval set by Width and Length.
- Select the actor to show handles you drag to change Width, Length and Depth. If the actor has several shapes, choose **Edit in Viewport** on the component to pick the one to edit.
- A puddle is shallow, so its Depth limits how much it can buoy up an object.

## Related

- [Water](../graphics/water.md)
- [Water Buoyancy](water-buoyancy.md)
