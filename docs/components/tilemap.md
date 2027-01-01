---
component: TilemapComponent
---

# Tilemap

Draws a Tilemap asset: a grid of tiles, with optional collision.

## Add it

Select an actor, then choose **Add Component > Rendering > Tilemap**. You can also place a ready-made actor from **Place Actors > 2D > Tilemap**. Tilemap assets in your project also appear in **Place Actors** and arrive already assigned.

## Settings

| Setting | Description |
| --- | --- |
| Asset | The [Tilemap](../assets/tilemap.md) to draw. |
| Sorting Layer | The layer the tilemap draws on. Default **Default**. |
| Order in Layer | Order within the layer. Higher values draw in front. Default 0. |
| Shading Mode | **2D**: lit by the scene's [2D Lights](light-2d.md), and unlit while the scene has none. **3D**: lit by 3D lights and environment lighting, like a Material surface. **Unlit**: always drawn as it is. Default **2D**. |
| Cast Shadows | Whether it casts a shadow in a lit world scene. Default off, because it is unlit. |

## Notes

- Use **3D** to light a 2D element in a 3D game. With **3D**, 2D Lights do not light it; with **2D**, 3D lights do not.
- Works in world scenes and in Scene Layers.
- The actor's position is cell 0, 0's bottom-left corner, and the map extends right and up. An [unbounded](../assets/tilemap.md#unbounded-maps) Tilemap puts its **Pivot** at the actor's position instead, and its bounds are its painted tiles.
- The Sorting Layer and Order in Layer apply to the whole tilemap. Inside it, the asset's own layers keep their order.
- Sorting Layers are listed back to front in **Project Settings > Game > Sorting Layers**. Layers further down the list draw in front.
- In Play the tilemap becomes a static body, so it needs no Rigid Body. Only tile collision shapes that block physics in the [Tileset](../assets/tileset.md), on layers that have **Collision** turned on in the Tilemap asset, collide. Tiles with no shapes stay passable. Shapes that block light cast 2D light shadows on layers with **Blocks Light** on. All of this holds for each Tilemap component of an actor.
- Paint tiles by opening the Tilemap asset.
- Scripts read and change one actor's tiles while the game runs with [Get Tile](../scripting/class/get-tile.md), [Set Tile](../scripting/class/set-tile.md) and [Clear Tile](../scripting/class/clear-tile.md), and find cells with [World to Tile](../scripting/class/world-to-tile.md) and [Tile to World](../scripting/class/tile-to-world.md). Changes belong to that actor for the session only: the asset, the Scene and other actors drawing the same Tilemap keep their tiles, and Play starts again from the painted tiles.

## Related

- [Tilemaps](../2d/tilemaps.md)
- [Tileset](../assets/tileset.md)
- [2D](../2d/index.md)
