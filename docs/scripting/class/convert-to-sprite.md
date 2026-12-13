---
node: render.convertToSprite
---

# Convert To Sprite

Turns a Texture into a Sprite value, so Set Sprite can show the whole image without a Sprite asset.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Texture | Texture Asset | The image to show. None gives no Sprite. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Sprite | Sprite Asset | A Sprite showing the Texture, for Set Sprite on a [Sprite](../../components/sprite.md) component or any other Sprite input. |

## Notes

- The Sprite shows the whole image with its pivot at the centre, one collision box over the whole image, and the project's **Pixels Per Unit**: the same as a Sprite made with **Convert to 2D > Create Sprite** from that Texture, before you edit it.
- It does not create an asset. Get Sprite reads the same value back, and comparing two conversions of the same Texture gives true.
- A Texture typed into the pin loads with the object that runs this node, so Set Sprite shows it at once. A Texture from a variable loads as that variable says; until it has loaded, the sprite keeps its current image.
- A Render Target Texture gives no Sprite.
- Dropping a Texture wire on a Sprite input adds this node for you.
- To set a pivot or collision shapes of your own, or to use the image in a Sprite Animation, make a [Sprite](../../assets/sprite.md) asset instead.
