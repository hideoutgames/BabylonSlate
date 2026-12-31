---
component: WaterRemovalVolumeComponent
---

# Water Removal Volume

Removes water inside a box, sphere, cylinder or capsule, such as the inside of a boat hull.

## Add it

Select an actor, then choose **Add Component > Water > Water Removal Volume**. You can also place a ready-made actor from **Place Actors > Water > Water Removal Volume**.

## Settings

| Setting | Description |
| --- | --- |
| Enabled | Removes water. Default on. |
| Shape | **Box**, **Sphere**, **Cylinder** or **Capsule**. Default Box. |
| Width | Size along local X for a box, in centimetres. Named **Diameter** for the round shapes. Default 400. |
| Height | Size along local Y. Hidden for a sphere. For a cylinder or capsule it is the total height, including a capsule's rounded ends. Default 400. |
| Length | Size along local Z. Box only. Default 400. |

Each size is 1 to 1,000,000 centimetres.

## Notes

- World scenes only.
- It removes water where the shape holds the water's surface, from every water body. It affects drawing, water queries and buoyancy.
- Queries and buoyancy find no water under the removed surface either, however deep. A volume wholly below the surface removes nothing, so an underwater room still counts as water.
- Each water body draws the holes of at most four volumes: of the enabled ones that reach it, the four nearest its centre, counted from the volumes' edges. For a Global Water Volume the centre follows the camera. Water shows inside any further volume, though queries and buoyancy still find none there.
- Disabling it brings the water back.

## Related

- [Water](../graphics/water.md)
- [Sample Water Surface](../scripting/class/sample-water-surface.md)
