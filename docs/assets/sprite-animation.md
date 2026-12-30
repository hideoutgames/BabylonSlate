---
asset: SpriteAnimation
---

# Sprite Animation

A 2D clip, played by an Animation Graph. Its frames are Textures or Sprites, or the cells of one sprite sheet.

## Create

- In the **Content Browser**, select one or more Textures, right-click or long-press one and choose **Convert to 2D > Create Animation**; for Sprites, or Textures and Sprites mixed, choose **Create Sprite Animation**. The new animation has one frame per asset in name order (`Run_2` before `Run_10`), sits beside the first one and opens. It is named after the first asset without its trailing number: `Run_1` makes `Run`.
- For a sprite sheet, select its Texture and choose **Convert to 2D > Create Sheet Animation**: it cuts a frame from every cell (see [Create from assets](../editor/content-browser.md#create-from-assets) for the starting cell size).
- Or choose **New Asset > 2D > Sprite Animation**.

Import each image as a Texture first. See [Importing](../editor/importing.md).

## Editor

Double-tap a Sprite Animation to open it.

- **Preview**: **Play** or **Pause** the clip, turn **Loop** on or off, and drag the scrubber. With **Loop** off, **Play** starts over once the clip has ended. The current frame and time sit next to the scrubber. A strip of frames sits below; tap a frame to select it. Every frame's image loads once when the animation opens, so playback never waits for an image.
- On a frame that is not from a Sprite, drag the collision shapes or their handles to change the frame's **Collision**. See [Collision shapes](../2d/index.md#collision-shapes).
- **Inspector**: an **Animation** section for the whole clip, a **Sheet** section in Sheet mode, and a section for the selected frame, titled **Frame 1**, **Frame 2** and so on. The header shows the frame count and total length.
- **Add Frame** adds a frame after the others. The duplicate button copies the selected frame, with its duration, pivot, collision and events, right after it. The remove button deletes the selected one; the last frame cannot be removed.

## Frames and sheets

**Source** chooses where the frames come from.

| Source | Frames |
| --- | --- |
| Frames | Each frame shows an **Image**: a Texture, or a Sprite. |
| Sheet | Every frame is a cell of one Texture, cut on a grid like a [Tileset](tileset.md). |

### Sprite frames

A frame whose **Image** is a [Sprite](sprite.md) uses that Sprite's Texture, pivot and collision shapes. Its **Pivot** and **Collision** show the Sprite's values and cannot be changed here; choose **Open Sprite** to edit them in the Sprite. A change to the Sprite shows in every animation that uses it.

### Sheet mode

1. Set **Source** to **Sheet**. The first Texture frame becomes the sheet's **Texture**, and each frame becomes a cell in turn.
2. Set **Cell Width** and **Cell Height** to the size of one frame on the sheet, and **Margin** and **Spacing** if the sheet has them. The **Sheet** header shows how many cells the Texture holds.
3. Choose each frame's **Cell**, or choose **Use All Cells** to make every cell a frame, in order.

Cells are numbered from 1, row by row from the top-left of the image. In the **Preview**, choose **Sheet** to see the whole Texture with its grid, where a ring marks the selected frame's cell and a dot the other frames': tap a cell to show it in the selected frame, or drag across cells to make them the frames, in reading order. Choose **Frame** to go back to the frame view.

Switching **Source** back to **Frames** keeps each frame's Texture or Sprite, and switching to **Sheet** again keeps the sheet settings.

## Settings

| Setting | Description |
| --- | --- |
| Source | **Frames** or **Sheet**. See [Frames and sheets](#frames-and-sheets). |
| Frame Duration | Length of every frame in milliseconds. Default 100. |
| Texture | Sheet mode: the sprite sheet. |
| Cell Width, Cell Height | Sheet mode: size of one cell in pixels. Default 32. |
| Margin | Sheet mode: border around the sheet, in pixels. |
| Spacing | Sheet mode: gap between cells, in pixels. |
| Image | Frames mode: the selected frame's Texture or Sprite. |
| Cell | Sheet mode: the selected frame's cell. The setting says so when the sheet has no such cell, and that frame is blank in the **Preview** and in the game. |
| Frame Duration (selected frame) | How long the selected frame shows. It follows the animation's **Frame Duration**, slightly greyed, until you change it; **Reset** makes it follow again. |
| Pivot | The point of the frame that sits at the actor's position, as fractions of the frame. 0.5, 0.5 is the centre. From the Sprite for a Sprite frame. |
| Collision | The frame's collision shapes, below the frame's rows. From the Sprite for a Sprite frame. |

A frame's size in the scene is its image's size in pixels (the whole Texture, the Sprite's Texture, or one cell) divided by the **Pixels per Unit** of the Sprite set on the actor's [Sprite](../components/sprite.md) component. The project's value and that of a frame's own Sprite do not count.

## Animation events

A frame can fire named Animation Events as it starts showing, such as a footstep on each contact frame. A 2D [Animation Graph](animation-graph.md#animation-events) playing the Sprite Animation fires them, and each name runs its own event node in the graph's Animation Object.

Select the frame, then tap **Add Event** under **Events** in the **Inspector**. Each event has a **Name**, a **Trigger Weight** (the weight the Sprite Animation must play at for it to fire) and an optional **Action**: **Play Sound** or **Spawn Particle System** at the actor. **Duplicate Event** adds a copy after it under the next free name, such as `Step_1`; tap **Remove Event** to delete one. A frame with events shows a small diamond on the frame strip; hold the pointer over it to see their names.

## Notes

- A Sprite Animation plays through a 2D [Animation Graph](animation-graph.md): a [Sprite Animation Player](../scripting/animation/sprite-animation-player.md) or [Sprite Blend Space Player](../scripting/animation/sprite-blend-space-player.md) in the graph plays it, and [Play Slot Animation](../scripting/class/play-slot-animation.md) plays one once on a slot of the graph. A Behaviour Tree's [Play Animation](../scripting/behaviour-tree/play-animation.md) task with **Clip Kind** set to Sprite plays one in place of the graph's output.
- The actor also needs a [Sprite component](../components/sprite.md). It shows the component's Sprite until the graph plays its first frame.
- While the clip plays, a **Sprite Collision** [Collider](../components/collider.md) follows each frame's shapes. The frame's Light Only shapes cast its 2D shadows, and its Physics and Light shapes too while that Collider makes them collide. Flip Frame mirrors them.

## Related

- [Sprites](../2d/sprites.md)
- [Sprite](sprite.md)
- [Tileset](tileset.md)
- [Animation Graph](animation-graph.md)
- [Animation Graph component](../components/animation-graph.md)
- [Texture](texture.md)
