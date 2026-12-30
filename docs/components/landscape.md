---
component: LandscapeComponent
---

# Landscape

A sculptable terrain: a grid of height points you raise, lower, smooth, flatten and paint in the viewport.

## Create it

A Landscape is created in Landscape mode, not through **Add Component** or **Place Actors**.

1. Open a world scene and set **Scene Mode** to **Landscape**.
2. In **Landscape Outliner**, choose **Create Landscape**. A new Landscape is 64 by 64 m (6400 by 6400 units) with 64 cells.
3. Pick a tool in the viewport toolbar and drag across the terrain.

## Tools and brush

| Tool | Effect |
| --- | --- |
| Raise, Lower | Moves points up or down. |
| Smooth | Averages points with their neighbours. |
| Flatten | Moves points toward **Flatten Height**. |
| Paint Layer | Paints **Paint Layer** 1 to 4 for the Landscape Material to use. The paint shows only with a Landscape Material that reads it. |

**Landscape Settings > Brush** sets **Radius** (default 400, in centimetres), **Strength** (0.25) and **Falloff** (0.5). **Flatten Height** shows for Flatten and **Paint Layer** for Paint Layer.

A brush changes the grid points inside its **Radius**. Where the cells are larger than the brush, a dab between the points changes nothing: raise **Radius** to more than a cell, or raise **Cells**. The **Cells** row shows the size of a cell.

## Settings

Select a Landscape in **Landscape Outliner**, then use **Landscape Settings**.

| Setting | Description |
| --- | --- |
| Name | The actor's name. |
| Size | Width and depth in centimetres, 100 to 409,600 (1 m to 4,096 m). Default 6400. |
| Cells | Cells along each side, 4 to 256. Default 64. Finishing a change resamples the height and paint data; fewer cells keep less detail. |
| Landscape Collisions | Makes the terrain solid in Play. Off by default. 3D physics only. |
| Landscape Material | A Material with the Landscape domain. Empty uses the default. |

## Notes

- World scenes only.
- Locked actors cannot be sculpted or edited.
- A Landscape Material reads the four paint weights with the [Landscape Paint Layers](../scripting/material/landscape-paint-layers.md) node.
- Distant landscape chunks automatically step down mesh detail (distance LODs) while sculpting, picking, placing and 3D collision stay at full resolution.
- With **Landscape Collisions** on, triggers and colliders that overlap meet the terrain like any other collider: they get [Event On Begin Overlap](../scripting/class/event-on-begin-overlap.md) with the Landscape as **Instigator** when they reach the ground.
- A Landscape in a Prefab or Class keeps its terrain in that asset, and every placed or spawned copy has it, with collision when **Landscape Collisions** is on.
- If a landscape's saved terrain data is missing or damaged, the landscape shows and plays flat and the **Output Log** says which one. Saving the scene keeps the stored data; sculpting the landscape replaces it.

## Related

- [Landscape and Foliage](../scenes/landscape.md)
- [Foliage](foliage.md)
- [Materials](../graphics/materials.md)
