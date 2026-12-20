# Color Palettes

Every color in the editor, from a light's **Color** in the **Inspector** to a graph's color input, uses the same color picker. Color palettes keep the colors your project uses close at hand: save a color once, then pick it in any color field.

## Pick a color

A color field shows a swatch button and the color's hex value, such as `#ff8000`. Some fields also have an **A** field for opacity, from 0 to 1.

- Type or paste a hex value into the field to apply it at once. A 3-digit value such as `#f80` applies when you press <kbd>Enter</kbd> or leave the field.
- Choose the swatch button to open the color picker. Drag in the large square to set saturation and brightness, and use **Hue** to change the hue. You can also type a **Hex** value, and fields with opacity show **Alpha**.
- **Before** and **After** compare the color you started with and the one you are making.
- **Done** applies the color, and its opacity, as one change that **Undo** reverts. **Cancel**, <kbd>Esc</kbd> or a tap outside the picker closes it without changes.

When several actors are selected and their colors differ, the swatch is grey and the hex field reads **Mixed Values**. The color you choose with **Done** applies to all of them.

## Use palette colors

With a project open, the picker shows a **Palette** section below its other controls:

- The list beside **Palette** chooses the palette to show. Every color picker in the project shows the same palette, and Haptic remembers your choice for the project on this device.
- Each swatch shows one of the palette's colors. Hover over or hold a swatch to see its name and hex value. The swatch that matches the picker's color is outlined.
- Choose a swatch to put its color in the picker. The picker stays open, so you can adjust the color before you choose **Done**. A field without opacity keeps its own opacity.

If the project has no palettes yet, the section says so; **Add Color** creates the first one.

## Save a color to a palette

Choose **Add Color** to add the picker's current color to the palette shown. The new swatch is named after its hex value, such as `#FF8000`. If the project has no palettes, **Add Color** first creates one named **Palette**.

Right-click a swatch, or hold it on a touch screen, for more:

| Action | What it does |
| --- | --- |
| **Rename** | Gives the color a name, such as `Accent`. Names are unique within a palette. |
| **Update to Current Color** | Replaces the swatch's color with the picker's current color. |
| **Duplicate** | Adds a copy of the color right after it, with a unique name such as `Accent 2`. |
| **Remove** | Removes the color from the palette. Fields that already use it keep their color. |

The **Palette Actions** button (**…**) beside the list holds **New Palette**, **Rename Palette**, **Duplicate Palette**, **Delete Palette**, **Export Palette**, **Load Palette** and **Edit Palettes in Project Settings**. **Duplicate Palette** adds a copy named `<Name> Copy` right after it and shows it. Deleting a palette that has colors asks you to confirm first.

## Edit palettes in Project Settings

Open **Project Settings > Color Palettes** to manage every palette at once.

| Setting | Description |
| --- | --- |
| Palettes | The project's palettes, in the order pickers list them. Choose one to edit its colors; it also becomes the palette pickers show. **Add Palette** adds an empty palette, the arrows reorder palettes and the trash button deletes one, asking first when it has colors. **Export Palette** and **Load Palette** work as in the picker. |
| Colors | The selected palette's **Palette Name**, **Duplicate** to copy it, and its colors. Each color row has a swatch, a name and a hex value: type a new name or hex in the row and press <kbd>Enter</kbd> or leave the field to apply it, or choose the swatch to open the color picker with opacity. The hex field takes `#rgb`, `#rrggbb` or `#rrggbbaa`, with or without the `#`; a value without the last two digits keeps the color's opacity. An invalid hex, or <kbd>Esc</kbd>, restores the color's hex. Changing a color doesn't rename it, even when its name is its old hex. **Add Color** adds a copy of the last color; the arrows reorder colors and the trash button removes one. |

Palettes are part of the project's settings: changes mark the project as unsaved and are saved with **Save All**. Like other Project Settings, palette changes can't be undone with **Undo** ([Undo and Saving](undo-and-saving.md#what-undo-does-not-cover)). Source control diffs show palettes under **Color Palettes**, with each changed color's old and new value.

## Export and load palettes

**Export Palette** saves the palette as a file named after it, such as `Warm Tones.hpalette`: a download in a browser, a save dialog in the desktop app and a share sheet on iPhone and iPad. Use it to share a palette between projects or with other people.

**Load Palette** opens a `.hpalette` file and adds it as a new palette, which becomes the palette pickers show. It never replaces a palette: a name the project already uses gets a number, such as `Warm Tones 2`. If the file can't be read, a notice says why and nothing is added.

## The .hpalette format

A `.hpalette` file is JSON text that lists the palette's name and its colors in order. Each color is a hex value with opacity, `#rrggbbaa`:

```json
{
  "kind": "colorPalette",
  "formatVersion": 1,
  "name": "Warm Tones",
  "swatches": [
    { "name": "Sunset", "color": "#ff8000ff" },
    { "name": "Glow", "color": "#ffd9a880" }
  ]
}
```

Colors are stored with 8 bits per channel. A loaded file may also use `#rgb` or `#rrggbb`, which is opaque.

## Palette colors in scripts

A **Palette Color** variable stores one color of a palette instead of a fixed color, so changing that color in **Project Settings** changes every variable that uses it. See [Palette colors](../scripting/pin-types.md#palette-colors).

## Convert palettes from other tools

Haptic reads and writes only `.hpalette` files. The bundled [Palette Converter](../projects/extensions.md#palette-converter) extension turns GIMP, Adobe, hex list and `.pal` palette files into palettes.
