---
asset: Sprite
---

# Sprite

A 2D image: one Texture with its pivot and collision shapes. To play several images in turn, use a [Sprite Animation](sprite-animation.md); its frames can be Sprites, which bring their pivot and collision.

## Create

In the **Content Browser**, choose **New Asset > 2D > Sprite**. Import your image first, so you can pick it as a Texture. See [Importing](../editor/importing.md).

Or select one or more Textures, right-click one and choose **Convert to 2D > Create Sprite** (**Create Sprites** for several): each Texture gets a Sprite beside it. See [Create from assets](../editor/content-browser.md#create-from-assets).

## Editor

Double-tap a Sprite to open it.

- **Preview**: the frame at its own proportions with a crosshair at the pivot and the collision shapes. Drag to move the view; pinch or use the mouse wheel to zoom. **Fit** and **Actual Size** return to their view. With **Collision** on, drag a shape or its handles to change it: edges snap to whole pixels and the position and size show in pixels while you drag. **Reset Collision** returns to one box over the whole image; turn **Collision** off to hide the shapes.
- **Inspector**: the Sprite's settings, and its collision shapes under **Collision**. See [Collision shapes](../2d/index.md#collision-shapes).

## Settings

| Setting | Description |
| --- | --- |
| Texture | The image to show. |
| Pixels Per Unit | Image pixels per world unit. The sprite's size in the world is its Texture's size divided by this. New Sprites take the project's **Pixels Per Unit** (default 1). |
| Pivot | The point of the image that sits at the actor's position, as fractions of the image. 0.5, 0.5 is the centre and 0, 0 the top-left corner. |
| Collision | The collision shapes, each with what it **Blocks**. The default is one Physics And Light box over the whole image. |

## Notes

- Sprites sample their Texture with nearest-neighbour filtering, so pixel art stays sharp.
- A [Collider](../components/collider.md) with the **Sprite Collision** shape collides with every shape that blocks physics, placed by the pivot.
- Light Only shapes cast 2D light shadows with no Collider. Physics And Light shapes cast only on an actor with a Sprite Collision Collider.
- A Sprite always shows its whole Texture. Re-importing the Texture at another size resizes the sprite.
- A script can show a Texture with no Sprite asset: [Convert To Sprite](../scripting/class/convert-to-sprite.md) gives the Sprite this asset would be when new.

## Related

- [Sprites](../2d/sprites.md)
- [Sprite component](../components/sprite.md)
- [Sprite Animation](sprite-animation.md)
- [Texture](texture.md)
