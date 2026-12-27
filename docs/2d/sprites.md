# Sprites

A Sprite shows a 2D image in your scene. A Sprite Animation plays a series of images frame by frame, driven by an Animation Graph.

## Make a Sprite

1. Import your image as a Texture. See [Importing](../editor/importing.md). A **Basic 2D** project already has one: the robot in **Robot**.
2. In the **Content Browser**, choose **New Asset > 2D > Sprite**. It opens at once.
3. In the **Inspector**, set **Texture**.

The **Preview** shows the image with a crosshair at the pivot and its collision shapes. Drag a shape or its handles to change it; see [Collision shapes](index.md#collision-shapes).

| Setting | Description |
| --- | --- |
| Texture | The image to show. |
| Pixels per Unit | Scales the sprite in the world: a higher value makes it smaller. New Sprites take the project's value (default 1). |
| Pivot | The point of the image that sits at the actor's position, as fractions of the image: 0.5, 0.5 is the centre and 0, 0 the top-left corner. |
| Collision | The collision shapes. The default is one box over the whole image. |

## Place a sprite

- In **Place Actors**, choose **2D > Sprite**, then set **Asset** on its Sprite component.
- Or pick your Sprite on the **Project** page; it is placed with the asset already set.
- Or select any actor and choose **Add Component > Rendering > Sprite**.

The [Sprite](../components/sprite.md) component has **Asset**, **Sorting Layer** and **Order in Layer**. It works in scenes and in Scene Layers. See [2D](index.md) for draw order.

## Show a Texture from a script

To show an image without making a Sprite asset, convert its Texture with [Convert to Sprite](../scripting/class/convert-to-sprite.md) and pass the result to Set Sprite on the Sprite component. Dropping a Texture wire on Set Sprite's input adds the node for you. The sprite shows the whole image as a new Sprite of that Texture would: pivot at the centre, one collision box over the image and the project's **Pixels per Unit**. Make a Sprite asset when you want your own pivot or collision.

## Make a Sprite Animation

1. Import each frame as its own Texture, or the whole sprite sheet as one Texture.
2. In the **Content Browser**, select the frames' Textures, right-click one and choose **Convert to 2D > Create Animation** (with Sprites among them, **Create Sprite Animation**). The animation opens with one frame per asset, in name order.
3. For a sprite sheet, select its Texture and choose **Convert to 2D > Create Sheet Animation**. It starts with square cells along a strip; adjust **Cell Width** and **Cell Height** for other grids, then choose **Use All Cells**, or pick each frame's **Cell**.

Under **Animation** in the **Inspector**, **Frame Duration** sets the length of every frame in milliseconds (default 100). **Add Frame** adds a frame, the duplicate button copies the selected one right after it and the remove button deletes the selected one. Each frame has its own **Pivot** and **Collision**, and its own **Frame Duration**, which follows the animation's until you change it.

Use Sprites as frames when you have already set their pivot and collision: the animation uses the Sprite's, and **Open Sprite** takes you to it. See [Sprite Animation](../assets/sprite-animation.md).

The **Preview** has **Play** / **Pause**, **Loop**, a scrubber with the current frame and time, and a strip of frames: tap a frame to select and edit it. In Sheet mode, **Sheet** shows the whole sheet; tap a cell to use it for the selected frame.

## Play it in the game

1. Create a [2D Animation Graph](../assets/animation-graph.md) (**New Asset > 2D > 2D Animation Graph**).
2. Select a state and set its **Sprite Animation**.
3. Set a Sprite on the actor's Sprite component: the animation draws in its place, and without one nothing shows in the game. **Compiler Results** warns about it.
4. Add an **Animation Graph** component to the same actor, and set its **Animation Graph**.

Switch states from scripts with [Jump to State](../scripting/class/jump-to-state.md) or by setting graph variables with [Set Anim Graph Variable](../scripting/class/set-anim-graph-variable.md).

## Collision

A Sprite's collision is a list of shapes over its image; a new Sprite has one box over the whole image. See [Collision shapes](index.md#collision-shapes).

- To collide, give the actor a [Rigid Body](../components/rigid-body.md) and a [Collider](../components/collider.md) with the **Sprite Collision** shape. It takes every shape that blocks physics, placed by the Sprite's pivot. While a Sprite Animation plays, it follows each frame's shapes.
- Light Only shapes cast 2D light shadows by themselves, with no Collider. Physics and Light shapes cast only while the Sprite Collision Collider makes them collide, so a decorative Sprite with its default box casts nothing.

## Things to know

- Sprites sample their textures with nearest-neighbour filtering, so pixel art stays sharp.
- Transparent parts of the image are cut out.
- Box 2D, Circle and Capsule 2D Colliders keep the size you set; only **Sprite Collision** follows the sprite.

## Related

- [Sprite](../assets/sprite.md)
- [Sprite Animation](../assets/sprite-animation.md)
- [Tilemaps](tilemaps.md)
