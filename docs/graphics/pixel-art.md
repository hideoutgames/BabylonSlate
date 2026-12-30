# Pixel art

**Pixel Art** draws the 3D world as few, large, hard pixels, like a low-resolution game enlarged on a modern screen. It works in both render modes, PBR and CEL, and with every Material, light, effect and camera you already use.

Turn it on in **Project Settings > Rendering > Pixel Art**, or check **Pixel Art Rendering** under **Options** when you [create the project](../start/first-project.md#options). It is off unless you turn it on.

It is not the **Pixel Art Optimized** option of Create Project. That option sets a project up for crisp 2D sprites (Pixel-Perfect Mode, Nearest Texture Filtering and a Custom Resolution) and does not change how the 3D world is drawn. A project can use both: created with both options, its picture is as tall as the design size, so each game pixel is one design pixel. That holds for a design height from 48 to 1,080, the range of **Picture Height**; a taller design size gets a picture 1,080 tall.

## How it draws

Haptic first draws the world finer than the picture you see, then decides each game pixel from the samples it covers:

- The surface that covers most of a game pixel wins, so a thin object in front of a wall does not disappear into it and does not grow either. Of two surfaces that cover about as much, the nearer one shows.
- Of that surface, the color that covers most wins. A game pixel is never a blend of two different things, so edges stay hard.
- Where no color has a majority, as on a detailed texture far away, the pixel takes the surface's average instead of flickering between texels.
- Each game pixel remembers its last color and keeps it while that color is still there and nearly tied, so edges do not flip back and forth as the camera drifts.

The picture is then enlarged by a whole number, so every game pixel is the same sharp square. The camera moves freely and smoothly, in perspective and orthographic views alike.

## Pixel style

**Pixel Style** decides what the game pixels stay with while the camera moves.

- **Fixed to Screen** keeps one grid on the screen, and the world moves behind it. Every square lines up with every other, and nothing snaps to the grid. An object's edge is drawn on new pixels as it moves over the grid, so its steps travel along it.
- **Fixed to World** keeps the pixels with what they show. An object keeps the pixels it is made of and slides over the screen with them, a whole screen pixel at a time, so its edges hold still.

In Fixed to World, each object that is small on screen or that moves has a grid of its own. A character's parts and what it carries share one. The ground, walls and other large surfaces are divided into blocks of about 32 game pixels that each have one.

Where it helps most and least:

- It helps most when the camera moves sideways, follows a character or drifts slowly.
- It helps little when the camera moves towards something or circles it. The object itself changes its size or its shape on screen then, so its pixels have to be chosen again.
- With a fixed camera and still objects, both styles look alike.

What it looks like up close:

- The squares of two objects, or of two blocks of one surface, need not line up. Where they meet, a square can show in part, or a thin shape on a large surface can step by less than a game pixel.
- As you come close, an object that has grown large on screen, or a block, is divided into smaller ones. Its pixels change once when that happens.
- Water moves with the blocks of the world its surface lies in, so its waves run through pixels that stay in place.
- Particles, glass and other see-through things move with the pixels of what is behind them.
- Turning the camera about its view direction does not turn the squares: they stay upright, and the picture is chosen again as it turns.
- Foliage, and anything else drawn as many copies in one, moves with the blocks of the world. So does a surface that bends by itself, such as swaying leaves.

Sliding needs room between game pixels and screen pixels. Where a game pixel is a single output pixel, such as with **Upscaling** set to **Pixelated** and a **Picture Height** at or above the design height, objects keep their pixels but move by whole game pixels.

[Scene Layers](../scenes/scene-layers.md) are not part of the picture. Menus, text and HUDs draw on top at the screen's full resolution.

## Settings

| Setting | Default | Description |
| --- | --- | --- |
| **Pixel Art** | Off | Draws the world as few, large, hard pixels. |
| **Pixel Style** | Fixed to Screen | What the game pixels stay with while the camera moves: see [Pixel style](#pixel-style). |
| **Picture Height** | 240 | How many game pixels tall the picture is, 48 to 1,080. A game pixel is always a whole number of screen pixels, so the picture is exactly this tall only where the screen's height divides by it: on a 1,440 pixel screen 240 gives game pixels of 6 by 6, on a 1,080 pixel screen game pixels of 5 by 5 and a picture 216 tall. |
| **Outlines** | Off | Hard outlines around scene geometry, in whole game pixels. |
| **Outline Color** | Near black | The line's color. |
| **Outline Width** | 1 | The line's width in game pixels, 1 to 4. |
| **Outline Surface Tint** | 0 | How much of the outlined surface's own color the line takes. 0 draws the Outline Color; 0.5 gives each object a darker line of its own color when the Outline Color is dark. |
| **Outline Distance Fade**, **Outline Fade Start**, **Outline Fade End** | Off, 5,000, 10,000 | Fades outlines out with camera distance instead of thinning them, since a line cannot be thinner than a game pixel. Distances from the camera, in world units (centimetres): the default fade runs from 50 m to 100 m. The Layer Camera of a 2D view stands at no real distance, so outlines never fade through it. |

Each scene can override every field in the **Inspector** when nothing is selected, under **Pixel Art**: one scene of a game can be pixel art and the next not, or use another height.

A number or a color of the outline shows in the Scene view as you change it. Turning Pixel Art or its outlines on or off, or changing the **Pixel Style** or the **Picture Height**, rebuilds the view.

## Outlines

Pixel Art has outlines of its own. A line is whole game pixels of one color, sits on the pixels just outside an object, and is drawn where that object is in front of what lies beside it or stands on it, so a wall has a line along its foot as well as along its top.

- While Pixel Art is on, its **Outlines** setting takes the place of CEL's outlines, in CEL and in PBR, so there are never two.
- An [Outline](../components/outline.md) component draws in game pixels too, with its own color. Its **Width** counts game pixels, rounded to a whole number from 1 to 4.
- With **Pixel Style** set to **Fixed to World**, a line moves with the object it belongs to.
- The editor's selection outline and gizmos stay at the screen's resolution.

## Textures

Textures that are sampled without filtering keep their hard texels: a texture with **Filter** set to **Nearest** on its Texture Sample, or every Material texture when **Nearest Texture Filtering** is on in **Project Settings > Game > 2D**. While Pixel Art is on, such textures also use smaller versions of themselves at a distance, so a tiled floor does not sparkle towards the horizon. Up close they look the same. A texture with [Smooth Filtering](../assets/texture.md#settings) on is sampled with filtering whatever these ask for, so it blends its texels and uses its own smooth smaller versions.

With distance, a texture fades from one smaller version to the next, so tiled ground and walls show no line where the version changes. A cut-out texture, such as leaves or a fence on a Material whose **Blend Mode** is **Masked**, steps from one version to the next instead, because a mix of two versions would thin its shapes. It keeps about as much of its shapes at a distance as up close, so it thins out into blocks instead of disappearing. A texture steps wherever it is used while a Masked Material samples it, or while a Sprite, Tilemap, 2D Texture or 2D Panel that cuts out its transparent parts shows the same image. If that image also covers a floor, give the floor a texture of its own to have it fade.

A texture that has no smaller versions gets them when the mode turns on. A game that turns Pixel Art on in the middle of play gives its textures theirs over the next few frames, so the switch does not cause a long frame; until a texture's turn it looks as it did. Textures that store numbers with more than 8 bits a channel, and compressed textures imported without smaller versions, stay as they are.

Only the Pixel Art picture reads these smaller versions, with its own shadows and water reflections. [Render Target Captures](../components/render-target-capture.md), [Mirrors](../components/mirror.md) and Reflection Probes in the same scene sample every texture as they do without Pixel Art, and a capture chooses its own levels of detail.

Sprites, tiles and 2D images keep their own texture sampling. A sprite or tilemap that stands in the world is part of the picture and becomes game pixels like everything else there; what is on a [Scene Layer](../scenes/scene-layers.md) is not.

## What does not apply

Pixel Art decides the size of the picture and keeps its pixels hard, so these have no effect while it is on:

- **Anti-Aliasing Method**: the world draws without MSAA or FXAA.
- **FSR Upscaling** in Post-Processing.
- **Resolution Scale** does not scale the picture. It only limits **Pixel Art Samples**, so that the mode never draws more than the same view would without it.

Bloom, fog, tone mapping, color grading, ambient occlusion, reflections, water, particles, decals and your own post-process passes are all drawn before the picture is reduced to game pixels, and keep working.

Render Target Captures, thumbnails and asset previews are drawn as without Pixel Art. A [Mirror](../components/mirror.md) is drawn for the view that shows it: its reflection has the size of the picture's samples, as it follows **Resolution Scale** without the mode, and shows in the picture as game pixels.

## Screen size

With **Custom Resolution** off, the picture fills the window and each game pixel is a whole number of the screen's own pixels. Where the window's size is not a multiple of the game pixel, the last column and row show only in part.

With **Custom Resolution** on, game pixels are whole pixels of the design size:

- With **Upscaling** set to **Pixelated**, the design size is already enlarged by a whole multiple, so Pixel Art's pixels stay square on screen. A **Picture Height** at or above the design height keeps the design size's own pixels and decides each of them from several samples instead of one, which is steadier in motion.
- With **Upscaling** set to **Smooth** and **Black Bars** on, the picture is fitted to the window with hard pixels while Pixel Art draws, whatever **Upscaling** says: fitted smoothly, every game pixel's edge would blur. The **Upscaling** setting shows a note while the project's own **Pixel Art** is on; a scene that turns the mode on by itself is fitted the same way, without the note. Game pixels are all the same size only where the window is a whole multiple of the design size, and a window smaller than the design size drops some of them. Choose **Pixelated** for game pixels of one size on every screen.
- With **Upscaling** set to **Smooth** and **Black Bars** off, the game fills the window at its own size and nothing is fitted.

## Cost

Each device decides how many samples a game pixel is chosen from with **Pixel Art Samples** in **Engine Settings > Scalability > Resolution**: 2, 3 or 4 a side (Low 2, Medium 3, High and Ultra 4). More samples hold a moving picture steadier and draw more.

The world never draws more samples than the same view draws pixels without Pixel Art, except that it always draws at least 2 a side. With a small **Picture Height** on a large screen the mode draws fewer pixels than the plain view.

The mode's own passes are small beside drawing the world. On a desktop GPU with a 3,840 × 2,160 screen they take about this much GPU time a frame, in milliseconds:

| Picture Height | Samples a side | Choosing the pixels | Outlines, when on |
| --- | --- | --- | --- |
| 240 | 2, 3, 4 | 0.02, 0.06, 0.12 | 0.07, 0.17, 0.19 |
| 540 | 2, 3, 4 | 0.03, 0.10, 0.18 | 0.14, 0.20, 0.25 |
| 1,080 | 2 | 0.17 | 0.29 |

At a **Picture Height** of 1,080 on that screen every device draws 2 samples a side, since more would be more than the plain view. Phones and tablets are slower than this. If a device struggles, lower **Picture Height** or **Pixel Art Samples**, or turn **Outlines** off. Wide outlines cost more than thin ones: every game pixel looks as far as the widest line in view.

The mode also keeps two pictures of its own, each as large as the picture you see (about 0.8 MB together at a Picture Height of 240, 17 MB at 1,080), and with outlines a third and the outline masks. In a frame where a Render Target Capture, a Mirror or a Reflection Probe draws, Haptic sets the plain filter of every such texture for it and the picture's filter again afterwards. On a desktop that takes about 0.01 ms of the frame for 30 textures sampled without filtering, 0.04 ms for 100 and 0.11 ms for 300. A frame without them changes nothing.

**Fixed to World** draws the world once, as Fixed to Screen does, and adds two small draws a frame. On a desktop GPU at 1,920 × 1,080 and a Picture Height of 240 it takes about 0.1 to 0.15 ms more GPU time a frame. A still object costs nothing on the main thread; one that moves costs about a thousandth of a millisecond. It keeps three more pictures of 16 bytes a game pixel, about 5 MB at a Picture Height of 240 and 100 MB at 1,080, so use it with a small Picture Height. A device that cannot draw such pictures shows the world Fixed to Screen.

If the device has no [graphics memory](index.md#scalability) left for them, the game keeps drawing without Pixel Art: the world shows at the size of its samples, enlarged smoothly, and [Get Effective Scalability](../scripting/class/get-effective-scalability.md) reports Pixel Art as off and names it. A lower **Picture Height**, a lower quality level or a smaller window brings it back.

In Play, `quality resolution pixelArtSamples 4` changes the sample count for the session.

## In the editor

The Scene viewport shows Pixel Art as the game does. To edit at the screen's resolution, clear **Show Pixel Art** in the viewport's **View** menu. The switch appears while the project or the open scene has Pixel Art on, and it only changes that viewport: Play and exported games follow the settings.

## From scripts

- [Set Pixel Art Enabled](../scripting/class/set-pixel-art-enabled.md) turns the mode on or off for the session.
- [Set Pixel Art Style](../scripting/class/set-pixel-art-style.md) chooses what the pixels stay with.
- [Set Pixel Art Outlines](../scripting/class/set-pixel-art-outlines.md) turns its outlines on or off and sets their color and width.
- [Set Pixel Art](../scripting/class/set-pixel-art.md) sets every field at once.

A script's change applies in the editor's Play, in a Preview Build and in an exported game alike. The outline's color, width, tint and fade change at once. Turning Pixel Art or its outlines on or off, or changing the **Pixel Style** or the **Picture Height**, rebuilds the view first, as in the editor, which can take a few frames.
