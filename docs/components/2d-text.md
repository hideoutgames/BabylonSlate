---
component: 2DTextComponent
---

# 2D Text

Draws text from a Font on a Scene Layer.

## Add it

Select an actor in a Scene Layer, then choose **Add Component > Overlay > 2D Text**. You can also place a ready-made actor from **Place Actors > Overlay > 2D Text**.

Type the words in the **Text** field below the other settings. For more room, open it in its own tab with the button next to **Text** ([Long text and code](../start/editor-tour.md#long-text-and-code)).

## Settings

| Setting | Description |
| --- | --- |
| Font | The [Font](../assets/font.md) to use. Empty uses the project's **Default Font** (**Project Settings > Fonts**), for Bitmap and MSDF alike. |
| Text Material | A Material with the **Text** domain. Its [Text Output](../scripting/material/text-output.md) colour multiplies the letters' colour while the letter shapes stay intact. |
| Material UV | How the Material's UVs map: Text Box spreads 0 to 1 across the whole text box (default). Each Glyph repeats 0 to 1 on every letter. |
| Renderer | Bitmap (default) or MSDF. See [Renderer](#renderer). MSDF needs an MSDF atlas on the Font, or on the Default Font when Font is empty; Haptic makes one when you import a font file or choose **Generate MSDF Atlas** on the Font ([Font](../assets/font.md#msdf-atlas)). The option is unavailable until it has one, and the reason shows under the row. |
| Size | Letter size in pixels, from 1 to 256. Default 32. |
| Scale | With a [pixel font](../assets/font.md#pixel-fonts), shown instead of **Size** and **Renderer**: the whole multiple of the font's **Pixel Size** to draw at, from 1 to 64. The resolved size in pixels shows beside it. Default 1. |
| Color | Colour of the letters. Default white. |
| Outline | Outline width in pixels, from 0 to 16. 0 draws no outline. With a pixel font, it rounds to whole font pixels: Outline 2 at Scale 2 is one font pixel. Default 0. |
| Outline Color | Colour of the outline. Default black. |
| Alignment | Left (default), Center or Right, against the text box. |
| Vertical Alignment | Top, Center (default) or Bottom, against the text box. |
| Wrap Width | Width of the text box in pixels. Text wraps at this width. 0 breaks lines only at line breaks. Default 200. |
| Wrap Height | Height of the text box in pixels. Extra lines can overflow the top and bottom. Default 64. |
| Bold, Italic, Underline | Letter styles. Default off. With MSDF, Bold and Italic are drawn from the atlas's one face (see [Renderer](#renderer)). |
| Hit Test | Ignore (default) lets taps pass through. Block takes the tap and stops it. Pass Through takes it and lets it continue to what is behind. |

## Renderer

Both renderers draw the same text the same way, so you can switch between them without moving anything:

- **Layout**: line breaks, letter spacing, line height, the text box, alignment, wrapping, underlines, Size To Content and Size To Revealed. MSDF takes each letter's advance and line height from its atlas and lays it out exactly as Bitmap lays out the same letter.
- **Colour, Outline width, Opacity, Tint**, Rich Text tags, reveal and letter effects, and Text Materials.
- **Missing letters**: a letter the MSDF atlas lacks is drawn as Bitmap in the Font's own face, then its fallbacks, as Bitmap draws it.
- **Font**: an empty Font uses the Default Font in both.

What differs, and why:

- **Edges**: Bitmap draws each letter once at its Size and the screen's pixel density, so its edges step when the text is shown much larger (a zoomed view or a scaled text). MSDF stays sharp at any scale. Very small MSDF text is a little softer than Bitmap.
- **Bold and Italic**: an MSDF atlas holds one weight and style. Bold thickens the letters by 2% of the Size on every side, and Italic leans them by a quarter of their height. Bitmap draws the Font's own bold and italic, or the browser's when the Font has none, so stroke weight and slant can differ slightly. For exact bold or italic letters, use a Font made from that face with its own atlas.
- **Outline width**: an MSDF atlas stores distances only a few of its pixels past each letter (its distance range). A wider Outline draws at the widest the atlas allows and a warning is logged once. Use Bitmap, or an atlas made with a larger distance range, for thick outlines.
- **Pixel fonts** always draw as Bitmap.

## Notes

- Scene Layers only.
- With Wrap Width 0 the text box is as wide as the longest line, and with Wrap Height 0 as tall as the lines; it is centred on the actor's position, and Alignment places shorter lines inside it. A text inside a parent is drawn exactly in the cell its slot gives it.
- Size, Wrap Width and Wrap Height are in pixels. Haptic divides them by **Pixels Per Unit** (**Project Settings > Game > 2D**, default 100) to get layer units.
- Dragging the handles of the box in the viewport changes Wrap Width and Wrap Height. It does not scale the letters.
- Inside a parent that draws a rectangle, the text asks for the size of its letters (Wrap Width and Wrap Height set to 0), or of its text box. A **Fill** alignment sets the text box to its cell's width or height, the lines wrap to it and the height follows, and the letters keep their size ([Elements inside elements](../scenes/scene-layers.md#elements-inside-elements)).
- A pixel font draws pixel perfect: no smoothing, letters on whole pixels, at whole multiples of its size. See [Pixel fonts](../assets/font.md#pixel-fonts).
- Pointer events need a [2D Button](2d-button.md) on the same actor.
- Change the text from a graph with **Set Text**. [Event On Text Changed](../scripting/class/event-on-text-changed.md) runs when it changes.
- The component also has **Opacity** and **Tint** variables. Animate them with [Tween 2D Opacity](../scripting/class/tween-2d-opacity.md) and [Tween 2D Tint](../scripting/class/tween-2d-tint.md), or use [Tween Text Color](../scripting/class/tween-text-color.md), [Tween Text Font Size](../scripting/class/tween-text-font-size.md), [Tween Text Outline](../scripting/class/tween-text-outline.md), [Tween Text Outline Color](../scripting/class/tween-text-outline-color.md) and [Tween Text Wrap Size](../scripting/class/tween-text-wrap-size.md).

## Related

- [Scene Layers](../scenes/scene-layers.md)
- [Font](../assets/font.md)
- [2D Rich Text](2d-rich-text.md)
