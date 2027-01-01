---
component: LayerComponent
---

# Layer Component

Shows a Scene Layer Actor or a whole [Scene Layer](../assets/scene-layer.md) from an actor in a world scene: on a flat panel in the world, such as a sign, a screen or a control panel, or on screen where the actor is, such as a nameplate or a health bar over a character.

## Add it

Select an actor in a world scene or an actor Class, then choose **Add Component > Rendering > Layer Component**. Scene Layers and Scene Layer Actor Classes can't hold one.

Pick what it shows in **Source**, then choose its **Space**.

## Settings

| Setting | Description |
| --- | --- |
| Source | A Scene Layer Actor Class, or a Scene Layer asset. Picking one with a Custom frame or canvas size also sets **Draw Size** to that size. |
| Space | **World** draws the content on a panel in the world, placed by the component. **Screen** draws it on screen at the point the component shows, always facing you and at the same size whatever the distance. Default World. |
| Draw Size | The canvas in design pixels: the content lays out on it as in a Scene Layer whose canvas is that size. Whole pixels, 1 to 16,384 a side. Default 500 × 500. |
| Pivot | The point of the canvas placed at the component: 0, 0 is the top left, 1, 1 the bottom right. Default 0.5, 0.5 (the centre). |
| Pixels per Unit | World only. Design pixels per world unit: the panel is Draw Size divided by this, then scaled by the actor and component. 0.01 or more. Default 1. |
| Blend Mode | World only. **Translucent** blends the content over what is behind it. **Masked** shows what is at least half solid as fully solid, in its own color, and hides the rest. An Additive element over a see-through one comes out brighter there than elsewhere, at most twice as bright. **Opaque** fills the whole panel, with **Background Color** where nothing is drawn, whatever **Background Opacity** is. Default Translucent. |
| Two Sided | World only. Shows the content, mirrored, from behind too. Default off. |
| Background Color, Background Opacity | What the canvas shows where nothing is drawn, beneath the content. Default fully transparent. |
| Receive Input | Taps, clicks and hover reach Buttons and other controls in the content. Default on. |
| Max Draw Distance | Hidden beyond this distance from the camera. 0, the default, is no limit. In a 2D view the distance counts along the plane, from the centre of the view. |
| Update Rate | World only. How often the panel redraws in Play: **Every Frame**, **Every 2nd Frame** or **Every 4th Frame**. Default Every Frame. |
| Manual Redraw | World only. The panel draws once, then only when a script calls **Request Redraw**. Default off. |
| Z-Order | Screen only. Order among Screen components; higher draws on top. Default 0. |

## The content

- A Scene Layer Actor Class shows as one instance of the Class, its Root at the centre of the canvas, as its Prefab editor's default frame shows it.
- A Scene Layer shows all its actors and runs its layer script. Its **Root** keeps where its origin sits on the canvas; **Draw Size** replaces its own canvas size, and its scaling does not apply.
- The content runs like any Scene Layer content: its scripts, Tick, timelines, buttons, layout and Post-Processing Panels all work. The canvas is all the content is ever shown on, so anchors move and stretch nothing: each element stays where it is placed on the canvas, and one placed past the edge of a smaller **Draw Size** is cut off.
- Each component has its own copy, created with its actor and removed with it. Changing **Source** in Play creates a new copy.
- Layer physics runs for a Scene Layer with physics enabled; a Class has no physics world of its own.
- Its content keeps ticking while the game is paused when its actor has **Tick on Pause**, or the Scene Layer does.
- A Save Game never stores the content. Loading a save that changes a Layer Component's selected settings, such as **Source** or **Space**, shows the content as they now are.

## World and Screen

| | World | Screen |
| --- | --- | --- |
| Where | A panel in the world, at the component, turned and scaled with it. Its front faces the component's −Z, as a Plane mesh's does. | On screen with its pivot at the component's position, one design pixel per pixel of the game's design resolution. |
| Hidden by | Walls and other geometry in front of it. | Nothing; it is hidden when the component is behind the camera or off screen. In a 2D view nothing is behind the camera, whatever the actor's Z-Order. |
| Draw order | Sorted with other see-through world surfaces. | Above the world and below every Scene Layer. Higher **Z-Order** on top; at the same Z-Order, nearer components draw over farther ones, which in a 2D view is the higher Z-Order of their actors. |
| Lighting and effects | Unlit, with its exact colors: exposure and tone mapping leave it alone, the scene's post-processing passes and anti-aliasing apply. Masked and Opaque panels take fog. | Like Scene Layers: [Scene Layer post-processing](../scenes/scene-layers.md#scene-layer-post-processing) applies, the scene's doesn't. |
| Shadows | Casts and receives none. | None. |

## Input

With **Receive Input** on, the pointer reaches the content in both spaces: hover, presses and clicks reach [2D Button](2d-button.md) events, and sliders, scroll boxes and joysticks follow a drag.

- On a World panel, a tap, hover or mouse wheel reaches the content only where the panel shows: geometry or a nearer panel in front of it blocks it. Scene Layers above the world take the pointer first. A panel with **Receive Input** off lets the pointer through to what is behind it.
- A drag that starts on a World panel keeps following it across the panel's plane.
- Keyboard and gamepad focus never moves into a Layer Component's content, so **Begin Editing** never works on a [2D Text Input](2d-text-input.md) there. A tap on the field still edits it.

## Scripts

| Member | Description |
| --- | --- |
| Get Layer Actor | The Scene Layer Actor it shows, for a Class source. Empty for a Scene Layer source. |
| Get Scene Layer | The Scene Layer its content runs in, for either source. Use it with the [Scene Layer](../scenes/scene-layers.md) nodes, such as Get Layer Camera. |
| Request Redraw | Draws a World panel again on the next frame, for **Manual Redraw**. |
| Project Cursor to Layer Component | Where the cursor lands on the canvas as the last frame showed it: **Hit**, **Layer Location** (in the layer's units, through its Layer Camera, as clicks land), **Canvas Position** (design pixels from the canvas's top left) and **Distance**. On a World panel, a physics body in front of it blocks the hit. A hidden component, or one of a hidden actor, is never hit. |
| Project Touch to Layer Component | The same for a finger. |
| Layer Actor Class, Scene Layer Asset | What **Source** picks, as two variables. **Layer Actor Class** wins while it is set, so clear it to show a **Scene Layer Asset**. |
| Space, Draw Size, Pivot, Pixels per Unit, Two Sided, Receive Input, Manual Redraw, Max Draw Distance, Z-Order | Readable and settable; a change applies at once. **Blend Mode**, **Background Color**, **Background Opacity** and **Update Rate** are set in the **Inspector** only. |

**Remove Scene Layer** and **Clear Scene Layer** leave a Layer Component's content alone: change **Layer Actor Class** or **Scene Layer Asset**, or remove the component instead.

## Editor

- The Scene and Prefab editors show the content on the component: on its panel in World space, and facing the camera with an orange outline in Screen space (hidden while **Show Outlines** is off in the viewport's **View** menu), at the size it would have in the world at its **Pixels per Unit**. The preview shows what the Class's Prefab editor or the Scene Layer's tab shows, unsaved edits included, and runs no scripts. It leaves out **Background Color**, **Background Opacity** and **Blend Mode**: an Opaque panel looks see-through where nothing is drawn until you play.
- A missing Source or a Class that is not a Scene Layer Actor shows an error on **Source** and nothing in Play.
- Class thumbnails don't draw the content.

## Performance

- Each component draws its content as a Scene Layer does. A World panel draws into its own image, then the world draws the panel. The image has **Draw Size** times the screen's pixel density pixels, so 400 × 400 is 800 × 800 pixels on a 2x display, whatever the size of the game window. Seen larger than that, it softens: keep **Draw Size** near the size the panel shows on screen, and lower **Pixels per Unit** with it to keep the panel's size in the world. That image is at most 4,096 pixels on a side and 4,096 × 2,048 in all, counted at the screen's pixel density; a larger **Draw Size** still shows whole, at a lower resolution.
- A World panel redraws only while it is in view, and only at its **Update Rate**. For content that rarely changes, turn on **Manual Redraw** and call **Request Redraw** after a change.
- A Screen component off screen or behind the camera costs nothing.
- At most 32 Layer Components with a **Source** can exist at once in Play, counting every actor and every component added in Play, and also those that are hidden, off screen or past their **Max Draw Distance**. One more shows nothing and logs a warning. It shows from the next frame after another one is removed.

## Related

- [Scene Layers](../scenes/scene-layers.md)
- [Scene Layer](../assets/scene-layer.md)
- [3D Text](text-3d.md)
