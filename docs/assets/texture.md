---
asset: Texture
---

# Texture

An image used by Materials, Sprites, Tilesets, Skyboxes and particles, with a usage that decides how Haptic stores it.

## Import

Textures are not created from **New Asset**. In the **Content Browser**, choose **Import** and pick a PNG, JPEG, WebP or GIF file. ENV and DDS prefiltered cube maps, and HDR panoramas (converted and prefiltered on import), become an environment cube Texture. [Skybox Creator](skybox-creator.md) also creates Textures. Haptic chooses a **Usage** from the file name. See [Importing Assets](../editor/importing.md).

## Editor

Double-tap the asset to open it. The window has **Preview** and an **Inspector**.

- **Preview** shows the image at **Fit** or **Actual Size**, with its usage, pixel size and zoom. Drag to move the image; pinch or use the mouse wheel to zoom about the pointer. **Fit** and **Actual Size** return to their view and undo any move or zoom. A cube Texture shows **Environment Cube** instead, because cube faces are not previewed.
- The **Inspector** has **Import**, **Compression** and **Area Light Emission**.

## Settings

| Setting | Description |
| --- | --- |
| Usage | What the image holds: **Albedo** for colors, **Normal** for a normal map, **Mask** for amounts such as roughness, metalness and occlusion, or **Pixel Art**, **UI**, **Skybox**, **Particle** or **Color Grading LUT**. It also decides how smaller versions are made ([below](#colors-and-masks)). Changing it can start a new compression. |
| Downsample | Store the texture at **Full**, **1/2**, **1/4**, **1/8** or **1/16** size. |
| Wrap U, Wrap V | What Materials draw beyond the image's edges, side to side (U) and up and down (V). **Repeat** starts the image again and is the default. **Clamp** goes on with the color at the edge, for labels and decals. **Mirror** turns every other copy around, which hides the seams of an image that does not tile. |
| Mipmaps | Whether Materials draw smaller versions of the image at a distance, which keeps far surfaces from shimmering. **Automatic**, the default, does so except where a [Texture Sample](../scripting/material/texture-sample.md)'s **Filter** is **Nearest**. **On** does so there too: texels stay hard-edged up close and blend far away. **Off** always draws the full image, which can shimmer. |
| Smooth Filtering | Off by default. Materials blend this Texture's pixels and, unless **Mipmaps** is **Off**, use smaller versions of it at a distance, even where a [Texture Sample](../scripting/material/texture-sample.md)'s **Filter** or the project's **Nearest Texture Filtering** asks for hard-edged ones. Turn it on when an imported model shows lines or blocks that should be smooth. Shown for Albedo, Normal, Mask and Pixel Art only; Sprites, tiles and 2D images keep their hard pixels. |
| Flip Green Channel | Off by default. Turn it on for a normal map made for DirectX, whose bumps look upside down without it: its green points down, and Haptic reads green as up. Materials then turn the green around as they read the map. Shown for Normal only. [Import](../editor/importing.md#textures) turns it on for a file marked `dx`. |
| Compression Quality | Effort of the GPU compression, from 0 (fastest) to 3 (best); 1 by default. 2 takes three to four times as long as 1 and is only slightly closer to the source. Shown for Albedo, Normal, Mask and Particle only. |
| Dependencies | How many assets this Texture depends on. Read-only; shown when there are any. |

**Wrap U**, **Wrap V**, **Mipmaps** and **Flip Green Channel** apply in every Material that samples the Texture, also on decals, particles and in previews. To draw one image in two ways, import it twice. Sprites, tiles, Tilemaps, 2D Textures and 2D Panels never draw past the image's edge and have hard pixels of their own, so these settings change nothing there. They are not shown for **Skybox** and **Color Grading LUT**.

**Compression** shows a state: **Not Compressed**, **Queued**, **Encoding**, **Compressed** or **Failed**. Albedo, Normal, Mask and Particle Textures are compressed in the background. The other usages stay uncompressed so their pixels are exact. If encoding fails, the Inspector shows the error and **Retry Encoding**.

In a compressed Texture made from a PNG, see-through pixels keep the color they are saved with, so the edges of leaves, decals and particles do not turn dark. Save the PNG with sRGB colors and without interlacing: one with another color profile, an interlaced one, and other formats with transparency, such as WebP, lose the color of fully transparent pixels when they are compressed.

### Colors and masks

Compression makes the smaller versions of an image that Materials draw at a distance, and stores the image itself smaller for **Downsample** or the project's size limit. In an Albedo or Particle Texture both average the light the colors give off, so fine detail keeps its brightness. In a Normal or Mask Texture they average the numbers themselves, which is what directions and amounts need. A Texture that is not compressed goes by how it is read: a [Texture Sample](../scripting/material/texture-sample.md) with **Color Space** set to **Color** averages its light, one set to **Data** its numbers. The exception is a Texture that samples with **Filter** set to **Nearest** read both ways while [Pixel Art](../graphics/pixel-art.md) is on: both then get the average of its light, so give a mask an image of its own.

Set **Mask** on an image that a [Texture Sample](../scripting/material/texture-sample.md) reads as **Data**. An image file whose name ends in a word such as `rough`, `metallic` or `ao` [imports as Mask](../editor/importing.md#textures); one named another way imports as Albedo, and a roughness map left on Albedo becomes rougher with distance than it should. A model's metallic-roughness, occlusion and specular strength images import as Mask and its normal maps as Normal. An image that the model also shows as a color stays Albedo.

A Texture that was compressed by an earlier version of Haptic keeps its smaller versions until it is compressed again. To do that, change its **Compression Quality** and change it back.

A model imported by an earlier version of Haptic has every image on Albedo. Its Textures stay so, also when the model is updated from its file, until you set their **Usage** to **Normal** or **Mask**.

**Area Light Emission** prepares the Texture for a textured [Rectangular Area Light](../components/area-rect-light.md). Picking the Texture as a light's **Emission Texture** prepares it automatically (the state shows **Preparing**), or choose **Prepare Emission**; **Cancel** stops a preparation you started here. Prepared data is saved with the asset and included in game exports.

A cube Texture's Inspector shows its container, encoding, face size and roughness mip levels. To light a scene with it, set **Environment Source** to **Texture** in the scene's settings and pick it in **Environment Texture**. To show it on a surface, pick it on a [Cube Texture Sample](../scripting/material/cube-texture-sample.md) in a Material.

A Texture imported from an HDR panorama shows **DDS** and **Linear RGBA16F** and keeps the panorama, so its **Face Size** stays editable:

| Setting | Description |
| --- | --- |
| Face Size | **128 × 128**, **256 × 256** or **512 × 512**. Changing it converts the panorama again behind a progress window; **Cancel** keeps the current cube. Faces are never larger than about a quarter of the panorama's width. |

ENV and DDS cubes, and HDR Textures imported before Haptic kept panoramas, show **Face Size** read-only. Import the `.hdr` again to change one.

## Related

- [Importing Assets](../editor/importing.md)
- [Skybox](../components/skybox.md)
- [Sprite](sprite.md)
- [Material](material.md)
