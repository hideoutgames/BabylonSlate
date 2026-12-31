---
component: 2DTextComponent
---

# 2D Text

Draws text from a Font on a Scene Layer.

## Add it

Select an actor in a Scene Layer, then choose **Add Component > Common > 2D Text**. You can also place a ready-made actor from **Place Actors > Common > 2D Text**.

Type the words in the **Text** field below the other settings. For more room, open it in its own tab with the button next to **Text** ([Long text and code](../start/editor-tour.md#long-text-and-code)).

## Settings

| Setting | Description |
| --- | --- |
| Font | The [Font](../assets/font.md) to use. Empty uses the project's **Default Font** (**Project Settings > Fonts**), for Bitmap and MSDF alike. |
| Text Material | A Material with the **Text** domain. Its [Text Output](../scripting/material/text-output.md) color multiplies the letters' color while the letter shapes stay intact. |
| Material UV | How the Material's UVs map: Text Box spreads 0 to 1 across the whole text box (default). Each Glyph repeats 0 to 1 on every letter. |
| Renderer | Bitmap (default) or MSDF. See [Renderer](#renderer). MSDF needs an MSDF atlas on the Font, or on the Default Font when Font is empty; Haptic makes one when you import a font file or choose **Generate MSDF Atlas** on the Font ([Font](../assets/font.md#msdf-atlas)). The option is unavailable until it has one, and the reason shows under the row. |
| Size | Letter size in pixels, from 1 to 256. Default 32. |
| Scale | With a [pixel font](../assets/font.md#pixel-fonts), shown instead of **Size** and **Renderer**: the whole multiple of the font's **Pixel Size** to draw at, from 1 to 64. The resolved size in pixels shows beside it. Default 1. |
| Color | Color of the letters. Default white. |
| Outline | Outline width in pixels, from 0 to 16. 0 draws no outline. With a pixel font, it rounds to whole font pixels: Outline 2 at Scale 2 is one font pixel. Default 0. |
| Outline Color | Color of the outline. Default black. |
| Alignment | Left (default), Center or Right, against the text box. |
| Vertical Alignment | Top, Center (default) or Bottom, against the text box. |
| Wrap Width | The widest a line runs before it wraps, in pixels. 0 breaks lines only at line breaks. Default 0, so a new text is the size of its letters. See [Wrapping](#wrapping). |
| Wrap Height | Height of the text box in pixels when nothing places the text. Extra lines overflow the top and bottom unless **Overflow Policy** says otherwise. 0 is as tall as the lines. Default 0. A text inside a parent is as tall as its lines, unless a **Fill** alignment gives it its cell's height or its cell is shorter. |
| Auto Wrap Text | Inside a parent, wraps the lines at the width the parent gives the text, so a narrower parent makes more lines and a taller text. Off, the text keeps the size of its lines and may run past its parent's edges (with Overflow Policy **Overflow**). Only a text inside a parent uses it. Default on. |
| Overflow Policy | What happens to letters that run past the text's box: **Overflow** (default) draws them anyway, **Clip** cuts them off at the box, and **Ellipsis** ends a line that does not fit with "…" and leaves out the rest. See [Overflow Policy](#overflow-policy). |
| Min Desired Width | Inside a parent, the least width in pixels the text asks for, so a short label still takes that much room. A wider text asks for its own width. 0 for none (default). Unlike **Min Width** in Size Limits, it only raises what the text asks for: a smaller cell can still give it less. A text that nothing places ignores it. |
| Bold, Italic, Underline | Letter styles. Default off. With MSDF, Bold and Italic are drawn from the atlas's one face (see [Renderer](#renderer)). |
| Hit Test | Ignore (default) lets taps pass through. Block takes the tap and stops it. Pass Through takes it and lets it continue to what is behind. |

## Wrapping

Lines wrap between words, as in Unreal's Text Block:

- A word that would run past the wrap width moves whole to the next line.
- The spaces where a line wraps belong to neither line: they do not add to its width, and the next line does not start with them. Spaces around a line break you type stay as typed.
- A word wider than the wrap width on its own breaks between letters.
- A no-break space never wraps, so it keeps the words around it together.

## Overflow Policy

The text's box is the rectangle its parent gives it, or, for a text that nothing places, its **Wrap Width** by its **Wrap Height**. Without a Wrap Width or Wrap Height, that side of the box is the lines' own size, so nothing runs past it.

- **Overflow** draws every letter, also past the box. A parent with [Clipping](../scenes/scene-layers.md#clipping) set to **Clip** still cuts them at its own edges.
- **Clip** draws only inside the box.
- **Ellipsis** shortens a line that is wider than the box: it keeps the letters that fit together with "…" and drops the rest, along with any spaces before the cut. An inline image that does not fit goes too. When the box is not tall enough for every line, the last line that fits ends with "…" and the lines after it are not drawn; the first line always stays. The "…" takes the style of the last letter kept, and in a reveal it appears with that letter.
- With **Auto Wrap Text** off, a text inside a parent keeps its lines unwrapped. With Clip or Ellipsis it then takes its cell's width and height as its box, so a long label in a narrow button is cut off or ends with "…".
- Clip and Ellipsis never change the size the text asks for: its parent lays it out as if every letter showed.

## Renderer

Both renderers lay the same text out the same way, so you can switch between them without moving anything. They share:

- **Layout**: line breaks, letter spacing, line height, the text box, alignment, wrapping, underlines, Size to Content and Size to Revealed. MSDF takes each letter's advance and line height from its atlas and lays it out exactly as Bitmap lays out the same letter.
- **Color, Outline width, Opacity, Tint**, Rich Text tags, reveal and letter effects, and Text Materials.
- **Missing letters**: a letter the MSDF atlas lacks is drawn as Bitmap in the Font's own face, then its fallbacks, as Bitmap draws it.
- **Font**: an empty Font uses the Default Font in both.

What differs, and why:

- **Detail**: both smooth their edges over one screen pixel. Bitmap draws each letter once at its Size and the screen's pixel density, so its corners and curves turn rough when the text is shown much larger (a zoomed view or a scaled text). MSDF stays sharp at any scale. Very small MSDF text is a little softer than Bitmap.
- **Pixel art**: in a game with **Upscaling** set to **Pixelated**, Bitmap text keeps hard edges, so no soft pixel is enlarged into a grey block. On a Mac its letters are also a little bolder there, because macOS thickens the text it draws, which keeps thin strokes from dropping out. **Native Resolution Scene Layers** draws it smooth again ([Sharp Scene Layers over pixel art](../graphics/index.md#sharp-scene-layers-over-pixel-art)). It also keeps hard edges on a [Layer Component](layer-component.md) in the world whose Blend Mode is **Masked**. MSDF is always smooth.
- **Bold and Italic**: an MSDF atlas holds one weight and style. Bold thickens the letters by 2% of the Size on every side, and Italic leans them by a quarter of their height. Bitmap draws the Font's own bold and italic, or the browser's when the Font has none, so stroke weight and slant can differ slightly. For exact bold or italic letters, use a Font made from that face with its own atlas.
- **Outline width**: an MSDF atlas stores distances only a few of its pixels past each letter (its distance range). A wider Outline draws at the widest the atlas allows and a warning is logged once. Use Bitmap, or an atlas made with a larger distance range, for thick outlines.
- **Pixel fonts** always draw as Bitmap.

## Notes

- Scene Layers only.
- With Wrap Width 0 the text box is as wide as the longest line, and with Wrap Height 0 as tall as the lines; it is centred on the actor's position, and Alignment places shorter lines inside it. A text inside a parent is drawn exactly in the cell its slot gives it.
- Letters are drawn one by one, from left to right. This suits Latin, Greek, Cyrillic, Chinese, Japanese and Korean text. Scripts whose letters join, stack or run from right to left do not read correctly, such as Arabic, Hebrew, Hindi and Thai.
- Characters with nothing to show, such as a zero-width space or a soft hyphen, take no room. An emoji joined from several, such as a family, draws its parts side by side.
- Size, Wrap Width and Wrap Height are in pixels, which are the layer's units: a Wrap Width of 200 is as wide as a 2D Panel 200 pixels wide.
- Dragging the handles of the box in the viewport changes Wrap Width and Wrap Height. It does not scale the letters.
- Inside a parent that draws a rectangle, the text asks for the size of its lines: as wide as its longest line, no wider than its **Wrap Width** when that is set, and as tall as its lines. Its Wrap Height is not used there. With **Auto Wrap Text** on, a parent narrower than the lines makes them wrap inside it and the height follows, and a **Fill** alignment gives the text its cell's width or height; the letters keep their size ([Elements inside elements](../scenes/scene-layers.md#elements-inside-elements)). With it off, the text keeps its own size whatever the parent, centred on a Fill alignment, and [Clipping](../scenes/scene-layers.md#clipping) decides whether what runs past the parent shows, unless its **Overflow Policy** is Clip or Ellipsis ([Overflow Policy](#overflow-policy)).
- A pixel font draws pixel perfect: no smoothing, letters on whole pixels, at whole multiples of its size. See [Pixel fonts](../assets/font.md#pixel-fonts).
- Pointer events need a [2D Button](2d-button.md) on the same actor.
- Change the text from a graph with **Set Text**. [Event On Text Changed](../scripting/class/event-on-text-changed.md) runs when it changes.
- A 2D Text placed from **Place Actors** is a **2D Text Actor**: drag from its reference (such as the actor's **Get** node in the layer's script) and pick **Set Text** or **Get Text** directly, or bind its **On Text Changed** ([Default actors](../scenes/actors.md#default-actors)).
- Scripts read and change the settings above through the variable of the same name, **Overflow Policy** as the text `overflow`, `clip` or `ellipsis`. **Scale** has none, and since a pixel font draws at its Scale, setting **Size** or using [Tween Text Font Size](../scripting/class/tween-text-font-size.md) changes nothing on such a text.
- The component also has **Opacity** and **Tint** variables. Animate them with [Tween 2D Opacity](../scripting/class/tween-2d-opacity.md) and [Tween 2D Tint](../scripting/class/tween-2d-tint.md), or use [Tween Text Color](../scripting/class/tween-text-color.md), [Tween Text Font Size](../scripting/class/tween-text-font-size.md), [Tween Text Outline](../scripting/class/tween-text-outline.md), [Tween Text Outline Color](../scripting/class/tween-text-outline-color.md) and [Tween Text Wrap Size](../scripting/class/tween-text-wrap-size.md).
- Placed in a container whose slot sets its size (a **Fill** alignment, a cell smaller than it, or anchors that stretch it), it draws at that size, but scripts, tweens and Timeline tracks read and write its **Wrap Width** and **Wrap Height** as you set them, so reading one and setting it back changes nothing. A value a script sets is the new authored value, and the slot still decides the drawn size. [Get Canvas Position](../scripting/class/get-canvas-position.md) reads where and how large layout drew a top-level actor.

## Related

- [Scene Layers](../scenes/scene-layers.md)
- [Font](../assets/font.md)
- [2D Rich Text](2d-rich-text.md)
