# Landscape and Foliage

Sculpt terrain and scatter models such as grass, rocks and trees with brushes, right in the scene viewport.

## Switch scene mode

With a Scene open, pick **Landscape** or **Foliage** in the **Scene Mode** picker in the toolbar. **Design** returns to ordinary editing. Each mode has its own windows. In the viewport toolbar the brush tools take the place of the gizmo tools down the left edge; beside them are the brush target (the landscape or Foliage Group the brush works on, with an arrow to pick another) and the brush settings. At the top right only **View** and **Viewport Settings** stay. Switching modes keeps the scene and its undo history.

To brush, drag with one finger, the mouse or a pen. A ring on the surface shows the brush. Choose **Navigate** to move the camera with the usual gestures.

## Sculpt a landscape

1. Switch to **Landscape**. In **Landscape Outliner**, tap **Create Landscape**. A flat landscape 64 × 64 m (6400 × 6400 units) across, with 64 cells per side, appears at the origin. The camera stays where it is; choose **Frame** to bring the landscape into view.
2. Pick a tool in the viewport toolbar and drag over the terrain.

| Tool | Effect |
| --- | --- |
| Raise, Lower | Push the ground up or down. |
| Smooth | Evens out bumps. |
| Flatten | Levels the ground to **Flatten Height**. |
| Paint Layer | Paints one of four material layers. |

**Radius**, **Strength** and **Falloff** are also in the viewport toolbar; both places edit the same brush. In a narrow viewport only **Radius** stays in the toolbar, and the arrow after it opens the others.

**Landscape Settings** holds the brush and the selected landscape:

| Setting | Description |
| --- | --- |
| Radius | Brush size in centimetres. Default 400. |
| Strength | How much each dab changes the ground, in metres for Raise and Lower. Default 0.25. |
| Falloff | The share of the radius that fades out towards the edge. Default 0.5. |
| Flatten Height, Paint Layer | Shown for the Flatten and Paint Layer tools. |
| Size | Width and depth, in centimetres, 100 to 409,600 (1 m to 4,096 m). |
| Cells | Cells per side, 4 to 256. Changing it resamples the existing shape. |
| Landscape Collisions | Lets 3D physics and **Drop** use the sculpted surface. Off by default. |
| Landscape Material | A Material or Material Instance with the **Landscape** domain. Without one, the landscape shows a checker pattern. |

Sculpting only changes the landscape selected in **Landscape Outliner**. A brush changes the grid points inside its **Radius**. Where the cells are larger than the brush, a dab between the points changes nothing: raise **Radius** to more than a cell, or raise **Cells**. The **Cells** row shows the size of a cell.

## Landscape materials

Set a Material's **Domain** to **Landscape** to unlock [Landscape Coordinates](../scripting/material/landscape-coordinates.md), [Landscape Height](../scripting/material/landscape-height.md), [Landscape Slope](../scripting/material/landscape-slope.md) and [Landscape Paint Layers](../scripting/material/landscape-paint-layers.md). Use them to texture by height or slope, or to blend the four painted layers with [Mix](../scripting/material/mix.md). See [Materials](../graphics/materials.md).

## Paint foliage

1. Switch to **Foliage**. In **Foliage Groups**, tap **New Group**.
2. Tap **Add Model** and pick Model assets. For each one, set **Weight** (its share of the instances), **Scale Range** (default 0.8 to 1.2) and an optional **Material** to use instead of the Model's own.
3. Pick **Paint Foliage** and drag over any visible, unlocked surface. **Erase Foliage** removes instances under the brush.

**Foliage Settings** controls the brush. The viewport toolbar shows **Radius** and **Density**, and the arrow after them opens the rest; both places edit the same brush. In a narrow viewport **Density** moves behind the arrow too.

| Setting | Description |
| --- | --- |
| Radius | Brush size, in centimetres. Default 400. |
| Density | How many of the group's instances the painted ground holds per square metre, counting those already there: painting over it again fills only what is missing. **Minimum Spacing** can keep it lower. Default 1. |
| Minimum Spacing | Closest distance between instances, in centimetres. Default 50. |
| Maximum Slope | Steepest surface, in degrees, that receives foliage. Default 60. |
| Align to Surface | Tilts instances to match the ground. On by default. |
| Random Rotation | Turns each instance randomly. On by default. |

Each paint stroke becomes one entry in **Foliage Outliner**, with its instance count. Select one to **Frame** it or **Delete Component**.

## Things to know

- Each stroke is one undo step. Press <kbd>Escape</kbd> or touch with a second finger to cancel a stroke before you lift. After that, **Undo** takes it back.
- A very wide or dense foliage brush can go on planting for a moment after you lift. The next press or key, or a switch to another window, ends the stroke: it keeps what it has planted so far, as one undo step. Paint over the ground again to fill what is missing.
- Where **Minimum Spacing** fills the ground before **Density** is reached, a stroke leaves the last gaps open, so about a tenth fewer instances stand there than would fit. Another stroke fills only some of those gaps.
- A single foliage stroke holds up to 20,000 instances.
- Foliage is static scenery: it has no collision, scripts or animation.
- Landscape collision works only in scenes whose **Physics World** is 3D. It needs no Collider or Rigid Body. A trigger that touches the ground overlaps the Landscape.
- Landscape chunks automatically step down mesh detail with camera distance (distance LODs), while sculpting, brush and foliage placement, and 3D collision always run at full resolution.
- Landscape and Foliage work in world scenes only, not in Scene Layers.

## Related

- [Landscape](../components/landscape.md)
- [Foliage](../components/foliage.md)
- [Scenes](index.md)
