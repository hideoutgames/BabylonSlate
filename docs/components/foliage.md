---
component: FoliageComponent
---

# Foliage

Holds the instances of trees, grass and rocks that you paint onto surfaces in the viewport.

## Create it

A Foliage component is created by painting, not through **Add Component** or **Place Actors**.

1. Open a world scene and set **Scene Mode** to **Foliage**.
2. In **Foliage Groups**, choose **New Group**, then **Add Model** for each Model the group scatters. **Duplicate Group** copies the selected group's Models and settings into a new group; strokes already painted stay with the original.
3. Pick **Paint Foliage** in the viewport toolbar and drag across a surface.

Each stroke adds an actor named after the group, such as **Foliage Group 1 Stroke**, with a Foliage component that holds the painted instances. **Erase Foliage** removes instances inside the brush. Deleting a Model asset removes its painted instances and keeps the other Models of each stroke.

## Group settings

| Setting | Description |
| --- | --- |
| Weight | How often this Model is chosen, 0 to 100. Default 1. |
| Scale Range | Minimum and maximum scale for each instance. Default 0.8 to 1.2. |
| Material | A Material to use instead of the Model's own (**Model Materials**, slightly greyed). **Reset** goes back to those. |
| Cull Distance | Distance from the camera, in centimetres, at which this Model's foliage stops drawing. 0 never culls. Default 12,000 (120 m). |
| Fade Range | Width, in centimetres, of the dithered fade-out that ends at **Cull Distance**. Default 1500. |
| Shadow Distance | Distance from the camera, in centimetres, beyond which this Model's foliage stops casting shadows. 0 follows **Cull Distance**. Default 4500. |

**Material**, **Cull Distance**, **Fade Range** and **Shadow Distance** also change the strokes already painted with the Model.

## Brush settings

In **Foliage Settings**:

| Setting | Description |
| --- | --- |
| Radius | Brush size, in centimetres. Default 400. |
| Density | How many of the group's instances the painted ground holds per square metre, counting those already there: painting over it again fills only what is missing. **Minimum Spacing** can keep it lower. Default 1. |
| Minimum Spacing | Smallest gap between instances, in centimetres. Default 50. |
| Maximum Slope | Steepest surface that receives foliage, in degrees. Default 60. |
| Align to Surface | Tilts each instance to the surface. Default on. |
| Random Rotation | Turns each instance by a random angle around the up axis. Default on. |

## Notes

- World scenes only.
- A Foliage component holds up to 20,000 instances. Paint more strokes for more.
- Foliage has no collision: characters and physics bodies pass through it. For a tree that stops them, place a [Mesh](mesh.md).
- In Play, foliage fades out and stops drawing past **Cull Distance**, and stops casting shadows past **Shadow Distance**. This device's **LOD Distance Scale** (**Engine Settings > Scalability**) multiplies all three distances. Distances count from the area of foliage nearest the camera, so nearby instances share one decision.
- The editor viewport always shows all foliage, however far the camera, so you can select and erase every stroke.
- Foliage switches to the Model's simpler levels as it gets smaller on screen when this device's **Auto LOD** and the Model's own are on, whatever its **Cull Distance**. Nearby instances switch together, when the largest of them is small enough ([Automatic LOD](../graphics/models.md#automatic-lod)).
- Mirrors, Reflection Probes and Render Targets show the foliage the main camera shows, even when they look elsewhere.
- Foliage lands on any visible surface the brush can hit, such as a [Landscape](landscape.md) or a [Mesh](mesh.md). The brush passes through what only the editor shows, such as icons and the boxes of Fog Volumes, Decals, Reflection Probes and Water Removal Volumes.

## Related

- [Landscape and Foliage](../scenes/landscape.md)
- [Model](../assets/model.md)
