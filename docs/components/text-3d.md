---
component: Text3DComponent
---

# 3D Text

Flat, unlit text drawn in the world.

## Add it

Select an actor, then choose **Add Component > Rendering > 3D Text**. You can also place a ready-made actor from **Place Actors > Basic > 3D Text**.

## Settings

| Setting | Description |
| --- | --- |
| Size | Text size in centimetres, at least 1. The slider goes to 10,000, and a script can set more. Default 100. |
| Color | The text color. Default white. |
| Alignment | Where each line lies along X: **Left** starts at the actor, **Center** has its middle there and **Right** ends there. Default Left. |
| Font | A [Font](../assets/font.md) asset. Empty uses a built-in typeface. |
| Text | The text, which can run over several lines. Default "Text". |
| Cast Shadows | Whether it casts a shadow in a lit world scene. Default off, because it is unlit. |

## Notes

- Works in world scenes and in Scene Layers.
- Lights and shadows do not affect the text, and it casts no shadow unless you turn on **Cast Shadows**.
- A new line goes under the one before it. The actor's origin stays at the bottom of the block, so the lines above move up.
- Without a Font, or with a Font that has no 3D typeface data, the text uses a built-in typeface with basic ASCII characters. Any other character, such as a letter with an accent, shows as a question mark. The Inspector then shows **Typeface** as **Built-in**, and says so when the Font you picked is the one without the data; see [Font](../assets/font.md#notes) for how to add it.
- Change the text from a script with the component's **Set Text** function.
- For text in HUDs and menus, use [2D Text](2d-text.md) in a Scene Layer.

## Related

- [Geometry](../graphics/geometry.md)
- [Font](../assets/font.md)
