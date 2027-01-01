---
asset: Font
---

# Font

A typeface for 2D Text, 2D Rich Text and 3D Text, imported from a font file.

## Create

Every project can use the [built-in Fonts](#built-in-fonts), Onest and Ark Pixel, without importing anything. Other Fonts are imported, not created from **New Asset**. In the **Content Browser**, choose **Import** and pick a TTF, OTF, WOFF or WOFF2 file. An MSDF atlas (a JSON glyph map with its PNG) also becomes a Font. See [Importing](../editor/importing.md).

Haptic makes an [MSDF atlas](#msdf-atlas) for each imported font file unless you turn **Generate MSDF Atlas for Fonts** off in **Engine Settings > Assets**. To make or replace one later, use **Generate MSDF Atlas** in the Font's Inspector, or hold the Font in the **Content Browser** and choose **Generate MSDF Atlas…**. To attach an atlas made with another tool, choose **Import MSDF Atlas…** instead.

## Editor

Double-tap a Font to open it. The window has **Preview** and an **Inspector**.

- **Preview**: type in the sample field and set **Size** to see the font. Below the sample, a waterfall shows it from 12 to 48 pixels, and **Glyphs** shows letters, digits and common symbols. The toolbar lists any sample characters that fall back to another font. For a [pixel font](#pixel-fonts), **Scale** replaces **Size**, with the resulting size in pixels beside it, and the sample, a waterfall at Scales 1 to 4 and the glyphs draw as 2D Text draws them: every font pixel a sharp square of whole screen pixels.
- **Inspector**: **Family**; **Pixel Size**, which makes the Font a pixel font; **Fallbacks**, other Fonts tried in order for characters this font does not cover; and **Representations**, which shows whether the Font has a **Source Font**, **Typeface**, **MSDF JSON** and **MSDF Atlas** (**Present** or **Missing**). Below the list are **Generate MSDF Atlas** (**Regenerate MSDF Atlas** once the Font has one; not for a pixel font), **Import MSDF Atlas** and, when the Font has an atlas, **Remove MSDF Atlas**. For a Font in a read-only folder, such as a [built-in Font](#built-in-fonts), everything here is off and the Inspector says why.

## Settings

| Setting | Description |
| --- | --- |
| Family | The family name of the font. |
| Pixel Size | For a pixel font: the height in pixels it was drawn for, from 1 to 128. 0 (default) is an ordinary font. See [Pixel fonts](#pixel-fonts). |
| Sample text and Size | The preview's text and size only; not saved. A pixel font's preview has **Scale**, from 1 to 16, instead of Size. |
| Fallbacks | Other Fonts to try, in order, for characters this font lacks. **Add Fallback** picks a Font. |
| MSDF Atlas | **Generate MSDF Atlas** makes the atlas from the Font's source font file (see [MSDF atlas](#msdf-atlas)). **Import MSDF Atlas** attaches a JSON and PNG pair made with another tool: pick one JSON and the PNG it names. A JSON that names no atlas page pairs only with a PNG of the same name that contains `msdf`, such as `Ui-msdf.png` for `Ui-msdf.json`. A second JSON or any other PNG in the pick is refused, and an atlas named after another font is attached only after you confirm. **Remove MSDF Atlas** deletes the atlas after you confirm; text set to MSDF then draws as Bitmap. |

In **Project Settings > Fonts**, **Default Font** is used when a requested font is unavailable, and **Global Fallback** picks the generic family (such as sans-serif) used last. A new project's Default Font is the built-in **Onest**, or **Ark Pixel 12px Proportional** when it is created with **Pixel Art Optimized**. A project created from a template keeps the template's Default Font. When the project no longer has its Default Font, Play and export stop with an error naming the setting if text would draw with it: pick another Font, or **None** to use the Global Fallback.

## Built-in Fonts

Haptic includes five Fonts that every project can use, whichever way it was created: **Onest**, with an MSDF atlas made by Haptic, and the four [Ark Pixel](#ark-pixel) pixel fonts. They come with Haptic, not with the project, so they are never copied into its `assets` folder.

- Every Font picker lists them. In the **Content Browser** they are in the read-only **Engine Content** folder, shown when **Show Plugin Content** is on (**Project Settings > Plugins**). You can open, preview and use them, but not change, move or delete them.
- An exported game includes a built-in Font only when the game uses it: a text, Font fallback or other asset names it, or it is the **Default Font** and some text could draw with it (a 2D Text or 2D Rich Text with no Font, a 2D Text Input, 2D Numeric Input or 2D Dropdown, a Class that adds components while the game runs, or a Code asset). A game with no text includes none of them.
- If Haptic cannot read its own files, for example a web editor that loses its connection while it loads, the **Output Log** says so, text in a built-in Font draws with the **Global Fallback**, and Play and export stop with an error until you reopen the project.
- Their licenses (SIL Open Font License) are listed in **Application Settings > Third-Party Notices** and in the notices every exported game includes.

## MSDF atlas

An MSDF (multi-channel signed distance field) atlas stores each glyph's outline as distances in a texture, so 2D Text with **Renderer** set to **MSDF** keeps sharp edges and corners at any size or zoom. Haptic makes the atlas itself, from the Font's source file, on your device: nothing is downloaded and no other tool is needed. Variable fonts are drawn at the Font's weight.

**Generate MSDF Atlas** opens these options:

| Option | Description |
| --- | --- |
| Characters | **Basic Latin** (letters, digits and punctuation of English), **Latin Extended** (default: the letters of European languages written in Latin script, with common punctuation, currency and maths symbols), **All Glyphs in Font**, or **Custom** with the characters you type. Characters the font lacks are skipped and listed when the atlas is done. |
| Glyph Size | Pixels per em the glyphs are drawn at, 8 to 256. Default 42. Larger keeps finer detail and needs more atlas space. |
| Distance Range | How far, in atlas pixels, the field reaches past each edge, 1 to 32. Default 8. An **Outline** on MSDF text can be at most half the range wide on screen, scaled from the Glyph Size to the text's Size (about 3 pixels for 32-pixel text at the defaults); a wider range allows wider outlines but makes each glyph's cell, and so the atlas, larger. |
| Padding | Empty pixels between glyphs, 0 to 16. Default 2. |
| Maximum Atlas Size | 512, 1024, 2048 (default) or 4096 pixels square. |

The atlas is a single page. When the characters do not fit at the Glyph Size, generation stops with a message: choose fewer characters, a smaller Glyph Size or a larger Maximum Atlas Size. A progress dialog shows the glyphs as they are made; **Cancel** leaves the Font as it was. Generating again replaces the atlas. A [pixel font](#pixel-fonts) draws its own bitmap glyphs, so **Generate MSDF Atlas** is not offered for one, and an atlas it already has stays in the Font unused.

The same font and options always give the same atlas. The atlas is saved with the Font and goes into exported games with it.

## Pixel fonts

A pixel font is drawn on a grid, one square per pixel, at one size. Set its **Pixel Size** to that size, such as 12 for a 12-pixel font, and 2D Text and 2D Rich Text draw it pixel perfect:

- Every pixel of a letter is either fully drawn or empty, with no smoothing at the edges.
- The text draws at whole multiples of the Pixel Size. **Scale** on the text picks the multiple and replaces **Size** and **Renderer**. A `[size=…]` tag in Rich Text rounds to the nearest whole multiple.
- Letters sit on whole pixels, and **Outline** grows in whole font pixels.

With **Pixel-Perfect Mode** on (**Project Settings > Game > 2D**), **Scale** 1 draws one font pixel as one screen pixel of the game's resolution.

### Ark Pixel

Haptic includes the Ark Pixel font (SIL Open Font License) as four [built-in](#built-in-fonts) pixel fonts: 12px and 10px, each Proportional and Monospaced. A project created with **Pixel Art Optimized** makes **Ark Pixel 12px Proportional** its **Default Font**, so 2D Text there is pixel perfect from the start. The 12px variants cover Latin, Greek and Cyrillic letters and Chinese and Japanese characters. The 10px variants cover fewer Chinese and Japanese characters, and 10px Monospaced has no Greek or Cyrillic. Korean and other scripts come from the fallbacks below. Its license is listed in **Application Settings > Third-Party Notices** and in the notices every exported game includes.

### Characters a font lacks

A character that a Font does not cover is drawn with its **Fallbacks**, then the **Default Font**, then the **Global Fallback**. The Global Fallback uses the device's own fonts, which cover most writing systems, so the characters of any language still show when a project's fonts lack them. Text draws one character after another from left to right, without joining or reordering them, so Arabic, Hebrew, and scripts that combine marks, such as Hindi and Thai, do not read correctly in 2D Text and 2D Rich Text. A pixel font draws such characters on its pixel grid too.

## Notes

- 2D Text and 2D Rich Text draw with **Renderer** set to **Bitmap** or **MSDF**. **MSDF** is available only when the Font has both the MSDF JSON and the MSDF Atlas; a text with no Font uses the **Default Font**'s atlas. Characters the atlas lacks are drawn as Bitmap in the Font's own face. A pixel font always draws as Bitmap. What matches and what differs between the two: [2D Text renderer](../components/2d-text.md#renderer).
- A Font that has the letters of a script is not enough for every script: see which ones [2D Text](../components/2d-text.md#notes) can draw.
- An MSDF atlas's JSON should carry the face's line box (`common.lineHeight` and `common.base`) and its distance range (`distanceField.distanceRange`). Without a line box, line height is estimated; without a distance range, 4 is assumed. A larger distance range allows wider outlines.
- Onest, a [built-in Font](#built-in-fonts), has an MSDF atlas made by Haptic, so MSDF text with no Font draws sharp in a new project from the start.
- 3D Text uses the Font's typeface data. Without it, the text uses a built-in typeface with basic ASCII characters. To add the data, convert the font file with facetype.js and import the JSON into the Font's folder, named after the Font: `Display.facetype.json` for **Display**.
- Play, Preview Build and exported games load each Font before they draw the text that uses it, and 2D Text with no Font and the labels of form controls use the **Default Font**. If a Font cannot be loaded, for example because its file is damaged, loading stops with an error that names the Font instead of drawing the text in another font.

## Related

- [Importing](../editor/importing.md)
- [2D Text](../components/2d-text.md)
- [2D Rich Text](../components/2d-rich-text.md)
- [3D Text](../components/text-3d.md)
