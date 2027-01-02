# 2D

Haptic builds 2D games with the same scenes, actors, scripts and physics as 3D games, seen through an orthographic camera, with sprites and tilemaps on top. You can switch a scene between 2D and 3D at any time, which also makes 2.5D games possible.

## Start a 2D game

- In the Project Browser, create a project from the **Basic 2D** starter. Its scene is 2D, uses 2D physics and has an orthographic camera, and **Pixel-Perfect Mode** is on. It comes with a robot Sprite on its starter Class, placed in the scene, so you can press Play or try Sprite settings before importing art of your own.
- Or open any scene and press the **3D** / **2D** button in the viewport toolbar (<kbd>Alt</kbd>+<kbd>V</kbd>). The scene remembers the mode and opens in it next time. For 2D physics, also set **Physics World** to **2D (Rapier)** in **Scene Settings**.

See [Your First Project](../start/first-project.md) and [Scenes](../scenes/index.md).

## The 2D viewport

- Content lies on the X/Y plane: +X is right and +Y is up.
- Drag to pan and pinch or scroll to zoom. Hold, then drag, to box-select.
- The gizmo moves on X and Y, rotates around Z and scales X and Y.
- The **Inspector** shows Position X and Y, **Z-Order**, Rotation Z and Scale X and Y.
- The orange outline shows what the scene's Layer Camera frames when Play starts: **Layer Camera Width** × **Layer Camera Height** (default 1600 × 900) centred on **Layer Camera Location**, in **Scene Settings**. It is hidden while the scene starts on a Default Camera actor, and while **Show Outlines** is off in the viewport's **View** menu.

## 2D lighting

Sprites and Tilemaps draw unlit until a scene holds a [2D Light](../components/light-2d.md). Add one from **Place Actors > 2D** (**2D Point Light** or **2D Global Light**) and the scene's Sprites and Tilemaps are lit by its 2D lights, with a **Global** light setting how dark the rest is.

Each Sprite and Tilemap has a **Shading Mode**:

| Mode | Lit by |
| --- | --- |
| 2D | The scene's 2D Lights. Unlit while the scene has none. Default. |
| 3D | 3D lights and environment lighting, as a Material surface is. Use it for 2D elements in a 3D game. |
| Unlit | Nothing: always drawn as it is, for glowing items, backdrops or HUD-like figures. |

## Units and pixels

**Project Settings > Game > 2D** holds the project-wide 2D settings:

| Setting | Description |
| --- | --- |
| Pixels per Unit | Texture pixels per world unit. Default 1, so one texel is one unit, as on a Scene Layer ([units](../start/units.md)). Sizes tilemaps in scenes; each Sprite has its own value. Scene Layers are measured in pixels and ignore it. |
| Pixel-Perfect Mode | Draws the 2D editor view at your screen's own pixels, with every texture pixel on whole screen pixels. Play and exported games snap an orthographic game camera to the pixel grid; a perspective camera moves freely, since rounding its position lines nothing up. |
| Nearest Texture Filtering | Samples every Material texture with nearest-neighbour filtering, in 3D too. Only available while **Pixel-Perfect Mode** is on. |

**Project Settings > Game > Sorting Layers** lists the named draw layers, ordered back to front. Default **Background**, **Default**, **Foreground** and **UI**. A new name applies when you press <kbd>Enter</kbd> or leave the field; a blank name, or one another layer has, is ignored. The order of the list alone decides what draws on top, whatever the names: **Add Layer** adds a layer at the end, in front of the others. A Sprite, Tilemap or Particle component whose layer is no longer in the list draws as on **Default**.

Sprites, tiles and 2D images always sample their textures with nearest-neighbour filtering, so pixel art stays crisp. Materials blend neighbouring texels unless a [Texture Sample](../scripting/material/texture-sample.md)'s **Filter** is **Nearest**.

To give a whole project the pixel-art look, turn on **Pixel-Perfect Mode** and then **Nearest Texture Filtering**. Every Material texture then draws each texel as a hard-edged square, on 3D models as well, in the editor, Play and exported games. The change shows at once, so you can compare both looks and turn it off again. To keep one Texture smooth, turn on its [Smooth Filtering](../assets/texture.md#settings).

While **Nearest Texture Filtering** is on, images you import get the **Pixel Art** usage unless their file name names another one (such as a normal map or a LUT). Pixel Art textures keep their exact source pixels: they are never compressed or scaled down. You can change the usage in the Texture's **Inspector**. See [Importing Assets](../editor/importing.md).

### The 2D editor view with Pixel-Perfect Mode

While **Pixel-Perfect Mode** is on, the **Scene** viewport in 2D draws at your screen's own pixels, as a [Scene Layer](../scenes/scene-layers.md) tab does, so the browser never smooths it. At the start one texture pixel covers one screen pixel at your display scale (two on a high-density screen). Pinch and the mouse wheel zoom smoothly. When the zoom comes close to a whole size (each texture pixel covering 1, 2, 3 or more screen pixels, or zoomed out each screen pixel showing 2, 3 or more texture pixels), the view settles on it and every texture pixel is the same size; keep zooming to move on. Between those sizes texture pixels can differ by one screen pixel, but they stay sharp. With **Pixel-Perfect Mode** off, or in 3D, the viewport draws as before.

## Draw order

- **Z-Order** sets depth. An actor with a higher Z-Order is nearer the camera and draws in front.
- Any whole number works, negative or large. Every 2D view (the 2D viewport, the Layer Camera and orthographic camera actors) draws every Z-Order, wherever the camera sits, so an actor never disappears because of its Z-Order.
- Between -1,000,000 and 1,000,000, actors one Z-Order apart always draw in order, and Project Cursor to Scene and Project Touch to Scene reach them. Beyond that they still draw, but neighbouring Z-Orders may draw in either order.
- In a 2D scene or a [Scene Layer](../scenes/scene-layers.md), an actor you place from **Place Actors** or the **Assets** window gets Z-Order 0. A copy you paste, duplicate or drag from the **Outliner** onto the viewport keeps the Z-Order of its original.
- Z-Order is for drawing alone: a [spatial sound](../audio/spatial-audio.md#in-a-2d-scene) is heard the same at every Z-Order.
- To stack new actors instead, set **Stack New 2D Actors** in **Engine Settings > Viewport** to **Scenes Only**, **Scene Layers Only** or **Both** (default **Disabled**). There, every actor you place, drag in, paste or duplicate goes one Z-Order above the highest actor that draws (Sprites, Tilemaps, meshes, text, particles and 2D elements), so it appears on top; several at once stack in order. Cameras and lights do not count.
- In both cases X and Y are kept, actors inside a pasted or duplicated group keep their offsets from their parent, and Camera actors keep their depth, since it is their distance from the scene.
- At the same depth, **Sorting Layer** and **Order in Layer** decide. Layers later in the project list draw on top, and within a layer a higher order draws on top. Two Sprites that have both the same always overlap the same way, see-through or not, but by their actors and not by the **Outliner** or by which appeared first. Give them different orders to choose.
- A Sprite or Tilemap with a Material of its own follows the same order, whatever the Material's Blend Mode.
- A see-through Sprite (a **Tint** alpha below 1) keeps its place in that order: an opaque Sprite or Tilemap that draws on top of it covers it. At the same Z-Order it shows over the opaque one instead while the camera is tilted more than about 8 degrees away from facing the scene, while water, a decal or a Material that reads the scene's depth (such as one with **Depth Fade**) is in view, and in a [render target capture](../components/render-target-capture.md). It switches from one frame to the next, so where a game does any of these, give the Sprite in front a higher Z-Order. The same helps when one of the two is itself turned about X or Y, since it no longer lies flat on its Z-Order.
- Two see-through Sprites on different Sorting Layers of the default list draw layer by layer, whatever their Z-Order.
- Particles draw over opaque Sprites and under see-through ones, whatever their order. A see-through Sprite that an opaque one covers is different: it goes under that one, and with it each see-through Sprite behind it that touches it. Particles at its Z-Order or in front of it then draw over all of them, from the moment the opaque one touches it. Particles behind it stay behind it.
- On a [Scene Layer](../scenes/scene-layers.md#draw-order), the **Outliner** and component order decide at the same Z-Order instead.

Sprite, Tilemap layers and Particle components each have a **Sorting Layer** and an **Order in Layer**.

## The game camera

A 2D game can look through the scene's **Layer Camera**: set **Default Camera** to **None** in **Scene Settings**, then set **Layer Camera Location**, **Layer Camera Width** and **Layer Camera Height**. Scripts move, turn and zoom it through [Get Scene Camera Manager](../scripting/class/get-scene-camera-manager.md) and **Get Layer Camera**.

A camera actor works too. The camera in a **Basic 2D** project's scene is the Default Camera and is already orthographic; **Orthographic Size** is half the view height in world units (default 500). See [Cameras](../graphics/cameras.md).

With **Pixel-Perfect Mode** and **Nearest Texture Filtering** on, Play pixel-matches these cameras: **Pixels per Unit** fixes the scale, the size or zoom picks a whole number of design pixels per texture pixel, and a window wider or taller than the design resolution shows more of the scene instead of stretching it. See [Pixel-matched cameras](../graphics/cameras.md#pixel-matched-cameras).

In such a project, the starter scene frames the design resolution at one design pixel per texel: its camera's **Orthographic Size** is half the design height in units and the Layer Camera's **Width** and **Height** are the design size in units. A new Scene has no camera actor, but its Layer Camera gets the same **Width** and **Height**. A Camera component you add later starts at **Orthographic Size** 500; its **Inspector** row shows the pixel scale that picks, so set it to half the design height in units for one pixel per texel.

## 2D physics

A scene with **Physics World** set to **2D (Rapier)** simulates on the X/Y plane. Use a [Rigid Body](../components/rigid-body.md) and a [Collider](../components/collider.md) with a 2D shape (Box 2D, Circle, Capsule 2D, or **Sprite Collision** to use the Sprite's own shapes). Tilemap layers with **Collision** on become solid ground with no extra components. In 2D, physics nodes such as [Line Trace](../scripting/class/line-trace.md) use the X and Y of their vectors.

A scene uses one physics world. Streamed scenes must match it. See [Physics](../physics/index.md).

## 2D navigation

Characters find their way round Tilemap collision, 2D Colliders and NavMesh Blockers on a [NavMesh](../components/nav-mesh.md) whose **Plane** is **2D (X/Y)**. A NavMesh placed in a scene with 2D physics starts that way. The setting is the NavMesh's own: the viewport's **3D** / **2D** button does not change it. See [Navigation](../ai/navigation.md).

## Collision shapes

[Tileset](../assets/tileset.md) tiles, [Sprites](../assets/sprite.md) and [Sprite Animation](../assets/sprite-animation.md) frames describe their collision the same way: a list of shapes drawn over the image, edited with the same tools.

| Shape | What it is |
| --- | --- |
| Box | A rectangle. A box over a whole tile is a solid tile: neighbouring solid tiles merge into one outline. |
| Circle | A circle. Its radius is measured across the image's width. |
| Polygon | A closed outline, convex or concave. |
| Chain | A line through points: a thin wall that blocks light from both sides. Turn on **Loop** to close it. |

Each shape has **Blocks**:

| Blocks | Physics | 2D light shadows |
| --- | --- | --- |
| Physics and Light (default) | Collides, and traces, sweeps and overlaps find it | Casts |
| Physics Only | Collides | Casts nothing |
| Light Only | Never collides, and no trace or overlap finds it | Casts |

When a shape casts a 2D light shadow:

- **Light Only** shapes cast on their own: they need no Collider or Rigid Body, and work in a scene of either physics world.
- A Sprite's (or frame's) **Physics and Light** shapes cast only while they collide: the actor needs a non-trigger [Collider](../components/collider.md) with the **Sprite Collision** shape, and its collision must be on. A Sprite with no such Collider casts nothing but its Light Only shapes.
- A tile's shapes cast on Tilemap layers with **Blocks Light** on; whether the layer's **Collision** is on does not matter.
- **Physics Only** shapes never cast.

### Edit shapes

The editor draws the shapes over the image in their Blocks color: **Physics and Light** in the accent color, **Physics Only** in teal and **Light Only** in amber with a dashed line. Under **Collision** in the **Inspector**:

- **Add Shape** adds a Box, Circle, Polygon or Chain. Tap a shape in the list or on the image to select it. A shape's duplicate button adds a copy in the same place right after it and selects it, up to 32 shapes; the trash button deletes it.
- The selected shape's **Blocks**, its **Position** and **Size** (a Box), **Center** and **Radius** (a Circle), and **Loop** (a Chain). Values are in the image's pixels.
- On the image, drag a selected shape to move it. A Box has a handle on each edge and corner, a Circle a handle on its edge for the radius. A Polygon or Chain has a handle on each point and a **+** handle in the middle of each edge: drag it to add a point there. Double-tap a point, or select it and press Delete, to remove it.
- Edges and points snap to whole pixels.

Shape positions are measured over the image from its top-left corner, so 0, 0 is the top-left and 1, 1 the bottom-right.

## HUDs and menus

Build on-screen interfaces in [Scene Layers](../scenes/scene-layers.md). They work the same over 2D and 3D scenes.

## In this section

- [Sprites](sprites.md)
- [Tilemaps](tilemaps.md)
