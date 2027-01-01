# Scene Layers

A Scene Layer is a flat 2D overlay that draws on top of the world: a HUD, a pause menu, a title screen. Layers stack, each with its own actors, and they stay put on screen however the world camera moves.

## Create and edit a layer

1. In the **Content Browser**, choose **New Asset > World > Scene Layer**. It opens at once.
2. The viewport is always 2D and unlit, and a layer you open for the first time shows its whole canvas. The orange frame is the layer's design canvas ([Canvas size and scaling](#canvas-size-and-scaling)); **Show Outlines** in the **View** menu hides it.
3. Add actors with **+** in the **Outliner**. In a Scene Layer, **Place Actors** opens on **Elements**: every built-in 2D element, in the groups below, after the ones you placed last under **Recently Used**. **Actors** lists the other built-in actors that work on a layer, and **Project** the assets you can place on one, such as Scene Layer Actor Classes, Prefabs, Models and Sprites. Search covers all three, 2D elements first. With one box, grid, 2D Panel, 2D Background Blur, Post-Processing Panel or button selected, a new element goes inside it: **Place Actors** names it at the top (**Place in Menu**, say), and the **×** beside the name places on the layer instead. An element you drag onto the viewport always goes on the layer itself. A button here is a 2D Button actor with no other visual, or with a 2D Panel, 2D Texture or 2D Material (an image button): a 2D Text placed into it becomes its centred label. You can also drag elements from the **Assets** window, which lists the built-in 2D elements first, under the same groups ([Place from the Assets window](actors.md#place-from-the-assets-window)).
4. Select an actor and use the box around it: drag inside to move, drag a handle to resize, drag the knob above it to rotate. A click or tap inside the box without moving selects whatever is under it, as anywhere else in the viewport, so you can pick an element drawn inside the selected one, and two quick clicks there count as a double-click. For **2D Text**, resizing changes the text box rather than the letters. A form control, a [2D Painter](../components/2d-painter.md) and a Virtualized List or Grid with a fixed size take the resize in their own **Width** and **Height**, as their **Size** row does; every other element takes it in its scale. A child placed by its parent shows only its outline when selected, the rectangle its parent gives it ([Elements inside elements](#elements-inside-elements)). Every selected element is outlined by its box, not by what it draws, so a 2D Text shows its text box ([Selection outlines](index.md#selection-outlines)); **Show Outlines** in the **View** menu hides the outlines, the line between the handles and the design canvas frame. While the actor's **Size** (or **Scale**) is linked in the **Inspector**, resizing keeps its proportions: an edge handle scales the other axis about the box's middle, and a corner keeps the aspect ratio.

With several actors selected, the **Inspector** shows what they all have and edits them together, as in a scene ([Several actors](actors.md#several-actors)).

### Layer settings

With nothing selected, the **Inspector** shows the layer's settings:

| Setting | Description |
| --- | --- |
| Name | The layer's display name. |
| Enable Physics | Off by default. When on, each copy of the layer simulates its Rigid Bodies and Colliders in its own 2D world. |
| Tick on Pause | Off by default. When on, every actor in the layer, its animations, the layer's Timeline Clips and its Scene Layer Script keep running while the game is paused by [Set Game Paused](../scripting/class/set-game-paused.md), whatever the actors' own **Tick on Pause**. Use it for pause menus. |
| Gravity | Gravity for that 2D world, in layer units (pixels) per second squared. Default 0, -981, 0: Earth's gravity at 100 pixels per metre. |
| Canvas Size | How big the design canvas is: **Fullscreen** (the default), **Desired** or **Custom**. See [Canvas size and scaling](#canvas-size-and-scaling). |
| Custom Size | Shown for **Custom**: the canvas's width (**W**) and height (**H**) in pixels. Default 400 × 300. |
| Root Pivot | The point of the canvas that sits on the layer's origin (0, 0), and the point of the screen it lines up with in the game. Pick it on the grid of nine points: the corners, the edge centres and the centre. Default **Center**. |
| Canvas Scaling | **Fit to Screen** (the default) or **True Pixel Size**. See [Canvas size and scaling](#canvas-size-and-scaling). |
| Camera Location | Where the layer's camera starts, as an offset from the view the canvas gives it. Default 0, 0. |
| Scene Layer Post-Processing | The project's Scene Layer post-processing, shared by every layer. It is the same list as **Project Settings > Rendering > Scene Layer Post-Processing**: an edit here changes it there too. See [Scene Layer post-processing](#scene-layer-post-processing). |

## What goes on a layer

2D components work only in Scene Layers. **Add Component** and **Place Actors** list them in these groups, with the ones you picked last under **Recently Used**. **Common** holds the everyday elements; **Place Actors** lists each element once, so **2D Button** is there and not under **Input**. In **Add Component**, the components that also work elsewhere are under **Other**, closed until you open it or search. On one actor, a new 2D element goes inside the actor's box or 2D Panel. To give a button a label, or to put an element inside a 2D Background Blur or Post-Processing Panel, select that actor and use **Place Actors** instead.

| Group | Components |
| --- | --- |
| Common | [2D Panel](../components/2d-panel.md), [2D Text](../components/2d-text.md), [2D Rich Text](../components/2d-rich-text.md), [2D Button](../components/2d-button.md), [2D Texture](../components/2d-texture.md), [2D Material](../components/2d-material.md) |
| Layout | [2D Vertical Box](../components/2d-vertical-box.md), [2D Horizontal Box](../components/2d-horizontal-box.md), [2D Overlay Box](../components/2d-overlay-box.md), [2D Named Slot](../components/2d-named-slot.md), [2D Size Box](../components/2d-size-box.md), [2D Scale Box](../components/2d-scale-box.md), [2D Wrap Box](../components/2d-wrap-box.md), [2D Uniform Grid](../components/2d-uniform-grid.md), [2D Grid Panel](../components/2d-grid-panel.md), [2D Scroll Box](../components/2d-scroll-box.md), [2D Spacer](../components/2d-spacer.md), [2D Safe Area](../components/2d-safe-area.md) |
| Input | [2D Button](../components/2d-button.md), [2D Focus Target](../components/2d-focus-target.md), [2D Joystick](../components/2d-joystick.md) |
| Form Controls | [2D Slider](../components/2d-slider.md), [2D Range Slider](../components/2d-range-slider.md), [2D Checkbox](../components/2d-checkbox.md), [2D Radio Button](../components/2d-radio-button.md), [2D Toggle](../components/2d-toggle.md), [2D Text Input](../components/2d-text-input.md), [2D Numeric Input](../components/2d-numeric-input.md), [2D Dropdown](../components/2d-dropdown.md), [2D Progress Bar](../components/2d-progress-bar.md) |
| Clip and Repeat | [2D Mask Panel](../components/2d-mask-panel.md), [2D Mask](../components/2d-mask.md), [2D Virtualized List](../components/2d-virtualized-list.md), [2D Virtualized Grid](../components/2d-virtualized-grid.md) |
| Helpers | [2D Painter](../components/2d-painter.md), [2D Background Blur](../components/2d-background-blur.md), [Post-Processing Panel](../components/post-processing-panel.md), and, in **Place Actors** only, the **2D Scene Layer Actor Switcher** |

Sprites, tilemaps, meshes, 3D text, sound, particles, Rigid Bodies, Colliders and Physics Constraints also work on a layer. Lights, cameras, skyboxes, water, fog volumes and Scene Streaming do not.

Everything on a layer is measured in [layer units](#canvas-size-and-scaling), which are pixels: a sprite or tilemap draws one pixel per texel whatever its **Pixels per Unit**, a 3D mesh draws one pixel per world unit, so a Box primitive is 150 pixels across, and physics bodies, collider sizes, speeds and gravity are in pixels too, at 100 pixels per metre, the same numbers as centimetres in 3D ([Units and Scale](../start/units.md)). An actor that draws nothing, and a lone 2D Focus Target, is a 100-pixel square, as an unscaled free 2D Panel is. Camera Shake's location strength is in world units, so it moves a layer's camera one pixel per unit. An actor's **Position** shows **px**, and the Scene Layer tab's grid has 100-pixel tiles in 10-pixel steps, with moves snapping to 10 pixels when snapping is on.

2D components that take a Material (2D Material, 2D Panel, 2D Joystick and the form controls) draw only [User Interface Materials](../graphics/materials.md#user-interface-materials), and 2D Text and 2D Rich Text only Text Materials. A mesh on a layer keeps using a Surface Material. Layers have no lights, so a mesh shows its Material's color without shading, lit Material or not, and a mesh with no Material shows the grey checker; it looks the same in the editor and while the game runs.

Meshes and 3D text whose Material is **Opaque** or **Masked** hide each other by depth, as in the editor: the nearer one shows, whatever order they were placed in. With a **Translucent**, **Additive** or **Multiply** Material, or while an actor fades, they blend in their sorting order instead. 2D content draws in its [draw order](#draw-order).

A 2D actor's **Inspector** shows **Size** instead of Scale: the width and height it is drawn at, in pixels, before rotation and including its parents' scale. Editing Size sets Scale, which scripts still read and change; its link keeps the proportions as Scale's does, and **Reset** returns to Scale 1. A mirrored actor shows its size without the sign and keeps its mirroring when you edit it or its anchors stretch it. For a lone **2D Text**, Size is the text box, and editing it sets **Wrap Width** and **Wrap Height**, as the box in the viewport does. For a lone form control, painter, **2D Virtualized List** or **2D Virtualized Grid**, editing Size sets the component's own **Width** and **Height** instead (on a list or grid, only on an axis whose mode is Fixed), so its letters, handle and items keep their shape; **Reset** also returns those to their defaults. With several actors selected, each keeps its own proportions. A sprite's Size is its Texture's pixels times its scale. An actor with no fixed size of its own keeps its Scale row: an empty actor, a group, or one with a tilemap (its size is the tiles you paint) or particles. In a Scene Layer Actor's **Prefab**, a 2D component's Transform shows Size the same way.

### Z-Order

An actor's **Z-Order** (in the **Inspector**, beside Position) decides which of two overlapping elements draws in front: the higher one. Any whole number works, negative, large or with gaps: actors at 1, 2 and 99 draw in that order, and no Z-Order ever hides an element or makes it miss a click. A component's Z-Order counts from its actor's, and a child actor's from its parent's. The Scene Layer tab and the game draw the same order:

- At the same Z-Order, the element placed later draws in front: the one lower in the **Outliner**, or one a script spawns while the game runs. Moving an actor in the **Outliner** changes which draws in front at once, in the editor and in Play.
- At the same Z-Order, translucent and opaque elements follow the same rule ([Draw order](#draw-order)).
- Meshes and 3D text draw over the layer's 2D content, whatever their Z-Order.

Buttons follow what is drawn: a tap goes to the element drawn in front. [Set Actor Z-Order](../scripting/class/set-actor-z-order.md) and [Get Actor Z-Order](../scripting/class/get-actor-z-order.md) change and read it while the game runs.

An actor with a mesh or 3D text can be tilted: its **Inspector** shows Rotation and Scale on X, Y and Z, while Position stays X and Y with **Z-Order**. In the viewport it keeps the 2D box; moving or rotating it there keeps its X and Y tilt.

To script the layer as a whole, set **Scene Mode** to **Script** and edit its [Scene Layer Script](../scripting/scene-scripts.md): each copy of the layer runs it for as long as that copy exists. To script layer elements, make a Class whose parent is **Scene Layer Actor**. Such Classes appear in **Place Actors** only while a Scene Layer is open. A new Scene Layer Actor starts with no components.

During Play, [Spawn Actor](../scripting/class/spawn-actor.md) creates a Scene Layer Actor Class in the copy of the layer whose script, actor or component runs it. The new element is drawn, laid out, picked and removed with that copy like the ones you placed. Spawned from anywhere else, such as a world actor, it is not created and a warning is logged.

In a Scene Layer Actor's **Prefab**, the orange frame shows the space the actor is designed for, and the **Prefab Root** sits on one of its points. The root has no box and does not move; move the components instead. The **Frame** menu on the viewport toolbar sets, as a Scene Layer's canvas does:

| Option | Description |
| --- | --- |
| Fullscreen | The default. The frame is a Fullscreen Scene Layer canvas, so the actor shows at the size it has on a layer. |
| Desired | The frame wraps everything the actor draws, including its child components. |
| Custom | The frame is the size you type in the **W** and **H** fields that appear beside the menu, in pixels. |
| Root Pivot | The point of a Fullscreen or Custom frame that sits on the Prefab Root, picked on a grid of nine points: the corners, edge centres or the centre. Default **Center**. A Desired frame follows the content instead. |

The frame is saved with the Class and only changes the editor view; it does not affect the game.

## Scene Layer Actor Classes

A Scene Layer Actor Class is a reusable piece of UI, such as a card, a dialog frame or a list row: its **Prefab** holds its 2D components, and you place it in a layer like any actor. Each placed instance follows the Class.

To let each instance hold its own content, add a [2D Named Slot](../components/2d-named-slot.md) where that content goes, such as under a dialog's title. Children you add to an instance in the **Outliner** go into the Class's box; choose a Named Slot in their **Slot** row under **Layout** to put them in it instead. Every instance fills its slots with its own children, in the editor and while the game runs, and instances placed in another instance's slot keep their own slots.

## Scene Layer Actor Switcher

The **2D Scene Layer Actor Switcher** shows one Scene Layer Actor Class at a time from its list, and the **Switch Scene Layer Actor** function changes it. Play loads every Class in the list with the layer, as it loads the **Item Class** of a 2D Virtualized List or Grid, so a Switcher or list inside another layer actor's Class works at any depth.

Select a placed Switcher, or open a Class whose parent is **Scene Layer Actor Switcher**, to edit its **Scene Layer Actors** in the **Inspector**:

| Setting | Description |
| --- | --- |
| Initial Index | The entry shown when the game starts. 0, the default, is the first; −1 starts empty. |
| Preview Entry | The entry the viewport shows. It only changes the editor view ([Nested Classes in the editor](#nested-classes-in-the-editor)). |
| Actor 1 Class | One row per entry (**Actor 1 Class**, **Actor 2 Class** and so on): the Scene Layer Actor Class it shows. **Add Scene Layer Actor** adds an entry. |
| Defaults | Per entry, the **Name** and **Visibility** its actor starts with, and a starting value for each of its Class's variables. A value follows its variable through a rename. A value whose variable was deleted stays as **Unknown Variable** with **Remove Value**, and one whose variable's type changed is flagged; the game ignores the first and uses the variable's default for the second, and **Compiler Results** warns about both. |

**Switch Scene Layer Actor** makes a new actor for the entry and removes the one shown before, so an entry you come back to starts afresh and runs its **Event Begin Play** again. Keep what must outlast a switch outside the entry, such as on the Switcher. Index −1 shows nothing. The index already shown, or one that is not in the list, changes nothing and logs nothing: the function then returns the actor that is shown.

## Draw order

2D elements on a layer draw in the same order in the editor and in the game:

- **Z-Order** decides first: a higher Z-Order draws in front ([Draw order](../2d/index.md#draw-order)).
- At the same Z-Order, the **Outliner** decides. An actor draws beneath its child actors, and an actor higher in the list draws beneath the ones after it, with all their children.
- On one actor, components draw in the order the **Inspector** lists them: an earlier component draws beneath a later one, and every component draws beneath the actor's child actors.
- This holds whatever the elements draw: an opaque image, a cut-out icon, a translucent Material or text. A form control's or joystick's own parts keep their order inside it, and an element after it covers them all. Only the open list of a [2D Dropdown](../components/2d-dropdown.md) draws above the elements after it at its Z-Order.
- A Sprite's **Sorting Layer** picks its band. On **Background**, or a layer listed before it, it draws among the 2D elements by these rules, and its **Order in Layer** never moves it past them. On **Default** or a later Sorting Layer (**Background** too, once you move it after **Default**) it draws above every 2D element of the layer, ordered among such sprites by Z-Order, then Sorting Layer, then Order in Layer, as in a scene ([Sprite](../components/sprite.md)).

So a backdrop needs no Z-Order of its own: make it the parent of what it backs, an earlier component on the same actor, or an actor above it in the **Outliner**. Selecting with a tap in the viewport picks the element that draws on top, and in Play that element takes the tap first.

A [2D Background Blur](../components/2d-background-blur.md) follows the same order: it blurs everything drawn before it (the world, lower layers and the layer's earlier elements), and everything after it, its children first, draws sharp over it.

A [2D Panel](../components/2d-panel.md) with no Texture or no User Interface Material, a [2D Material](../components/2d-material.md) with no User Interface Material and a [2D Button](../components/2d-button.md) draw nothing, so use them as invisible containers and tap areas; you can still select them in the viewport. A [2D Texture](../components/2d-texture.md) with no Texture draws a solid square in its **Tint**.

**Tint** and **Opacity** in the **Inspector** color and fade a 2D element. A 2D Texture, 2D Material, 2D Panel, 2D Background Blur and the form controls show both; 2D Text, 2D Rich Text, 2D Painter and 2D Joystick show **Opacity**. Every layout box, the 2D Button and the Post-Processing Panel show **Opacity** too, since they hold other elements. The 2D Spacer, 2D Mask and 2D Focus Target have neither.

### Opacity

**Opacity** fades an element and everything under it, as **Render Opacity** does in Unreal: an element draws at its own Opacity times the Opacity of every element above it, so a box at 0.5 holding a text at 0.5 draws the text at 0.25. **Tint** colors only its own element. The editor and the game fade alike.

- On one actor, a component fades with the component it is attached beneath.
- Child actors fade with their parent actor's container: the layout box at the top of its components, which places them, or else its first top-level component with an Opacity. An actor with neither, such as an anchor helper or a 2D Mask or 2D Focus Target helper, passes its parent's fade through to its children.
- A 2D Virtualized List's or Grid's items fade with the list, and a Switcher's entry with the Switcher.
- Opaque, cut-out and translucent content fades the same way. A cut-out icon keeps its cut, and its edges fade with the rest.
- A 2D Mask or 2D Mask Panel still clips what it holds. A Mask Panel's Opacity fades what it clips.
- A [Post-Processing Panel](../components/post-processing-panel.md)'s content draws faded into the panel's image, so its Material reads the faded content in Scene Color. Its result is drawn as the Material leaves it.
- Fading changes only what is drawn, as in Unreal: a button or form control at Opacity 0 still takes taps and focus. Set the [Visibility](#visibility) of a menu that has faded out to **Collapsed** or **Hidden**.
- A script's **Opacity** variable is the element's own value, never the faded result. [Tween 2D Opacity](../scripting/class/tween-2d-opacity.md) animates any element with an Opacity, so tweening a box fades all it holds.

## Visibility

Every Scene Layer actor and every 2D component has a **Visibility** in the **Inspector**, as a widget has in Unreal. It replaces the **Visible** checkbox a scene's actors have.

| Setting | Draws | Keeps its place in the layout | Taps, clicks and focus |
| --- | --- | --- | --- |
| Visible | Yes | Yes | Yes. Default. |
| Collapsed | No | No: the elements beside it close the gap | No |
| Hidden | No | Yes: it keeps its size and the gap stays | No |
| Not Hit-Testable (Self and All Children) | Yes | Yes | No, for it and everything it holds |
| Not Hit-Testable (Self Only) | Yes | Yes | No for its own visuals; the elements it holds still take them |

- Collapsed and Hidden apply to everything an element holds: its child actors and the components attached beneath it are not drawn either.
- A Not Hit-Testable element lets taps and clicks pass through to what is under it, as **Hit Test** Ignore does, and keyboard and gamepad focus skips it. A Not Hit-Testable scroll box does not scroll by wheel or drag. Its own **Hit Test** setting stays as it is for when it is Visible again. For an actor, its own visuals are its components.
- In the viewport a Collapsed or Hidden element is not drawn either and cannot be tapped; select it in the **Outliner**. A Not Hit-Testable one is drawn and can still be selected.
- The eye in the **Outliner** switches a layer actor between **Visible** and **Collapsed**, and shows the closed eye for a Collapsed or Hidden one.
- Scripts read and set it with [Get Element Visibility](../scripting/class/get-element-visibility.md) and [Set Element Visibility](../scripting/class/set-element-visibility.md). [Set Actor Hidden in Game](../scripting/class/set-actor-hidden-in-game.md) and [Set Visibility](../scripting/class/set-visibility.md) still work: hiding sets Collapsed and showing sets Visible, and [Is Actor Hidden in Game](../scripting/class/is-actor-hidden-in-game.md) and [Is Visible](../scripting/class/is-visible.md) read whether the element's own setting draws. A Timeline's **Visible** track on a layer actor sets Visible or Collapsed.

## Nested Classes in the editor

The Scene Layer viewport and a Scene Layer Actor's **Prefab** draw what Play shows inside a Switcher or a list when the game starts, laid out exactly as Play lays it out:

- A Switcher shows the entry its **Initial Index** picks. To look at another entry, choose it in the Switcher's **Preview Entry** row in the **Inspector**. Preview Entry only changes the editor view: it is not saved, does not mark the layer as changed, and Play still starts with **Initial Index**.
- A 2D Virtualized List or Grid shows the items its window holds at its **Scroll X** and **Scroll Y**, up to 50, each with its **Item Class**'s own settings, since item data only exists in Play.
- Content nested deeper (a list inside a Switcher entry, a Switcher inside a list item) shows too, with the same limits Play has, up to 1,000 nested elements in one view.
- While a **Timeline** clip plays or you scrub it, each frame shows what that frame's Switchers and lists hold.

This content belongs to its Class. It is not listed in the **Outliner** and is never saved into the layer. Clicking it selects the Switcher or list that shows it, and a drag selection leaves it out. To change it, double-click it in the viewport, or use the open button beside the entry's Class row or the **Item Class** row, to open its Class. Edits to the Class, its parent Classes and the assets it uses show in every layer as you make them.

## Elements inside elements

An actor whose parent draws a rectangle is placed by that parent, as a widget is by its panel in other UI tools: a 2D Text inside a 2D Button, a 2D Panel inside another panel, a control inside a box. The parent is any actor with a **2D Panel**, **2D Button**, **2D Texture**, **2D Material**, **2D Background Blur**, **Post-Processing Panel**, a form control, or a layout box (**2D Vertical Box**, **2D Horizontal Box**, **2D Overlay Box**, **2D Named Slot**, **2D Size Box**, **2D Scale Box**, **2D Wrap Box**, **2D Uniform Grid**, **2D Grid Panel**, **2D Scroll Box**, **2D Mask Panel**, **2D Safe Area**, **2D Virtualized List** or **2D Virtualized Grid**). The children of an actor that only has text, a painter, a joystick, a mesh or nothing stay free. An actor that sits directly on the layer is placed by its [anchors](#canvas-and-anchors).

The same goes for components inside one actor, as in a Scene Layer Actor Class's **Prefab**: a component attached beneath a component of those kinds, such as a 2D Text beneath a 2D Panel, is placed by it however the actor is scaled. A component at the top of the actor is placed by the actor as before.

Layout works as in Unreal's UMG. Every element has a size it asks for: a text the size of its letters (its lines no wider than its **Wrap Width** when that is set), a form control or painter its **Width** and **Height**, a joystick twice its **Radius**, a texture or material its own size (or, with **Size to Content**, its children's), a panel, button, Background Blur or Post-Processing Panel its children plus its Content Padding, and a box what its children ask for. The parent then gives each child a cell, and the child's **Slot** settings place it there. A child never gets more than its cell: with **Left**, **Center** or **Right** (or **Top**, **Center** or **Bottom**) it keeps the size it asks for unless that is larger than its cell less its slot Padding, and then it takes the cell's size. A text given less width than its lines wraps inside it, its height following. A placed child has no position, rotation or scale of its own: it never stretches with its parent, so text keeps its letters' size, and it turns and fades with its parent. Use its [Render Transform](#render-transform) to move, turn or scale what it draws.

### Slot

The **Slot** rows of the **Inspector** depend on the parent:

| Setting | Description |
| --- | --- |
| Size | In a Vertical, Horizontal or Scroll Box only. **Auto** takes the size the child asks for along the stack; **Fill** shares the space the Auto children leave. Default Auto. |
| Fill Weight | In a Vertical, Horizontal or Scroll Box only: a Fill child's share of that space, against the other Fill children's. Default 1. |
| Fill Empty Space | In a Wrap Box only: the child shares the space left at the end of its line with the other children set to it. Off by default. |
| Row, Column | In a Uniform Grid or Grid Panel only: the child's cell, counted from 0. Default 0. |
| Row Span, Column Span | In a Grid Panel only: how many rows or columns the child covers. Default 1. |
| Horizontal Alignment | **Left**, **Center**, **Right** or **Fill**: where the child sits across its cell. **Fill** makes it as wide as the cell less its Padding. |
| Vertical Alignment | **Top**, **Center**, **Bottom** or **Fill**. |
| Padding | Space kept around the child inside its cell, in pixels: Left, Top, Right, Bottom. Default 0. Type one value for all four sides, two for Left and Right then Top and Bottom, or four. The arrow beside the field shows a field per side, each with its unit; the row's label names it, **Padding (px)**, so the four values keep the whole field. This is the slot's Padding, around the child; the parent's own **Content Padding** under **Layout** is the space it keeps between its edges and all its children. |

| Parent | Cell | Default alignment |
| --- | --- | --- |
| Vertical Box, Horizontal Box, Scroll Box | One per child along the stack, from the start | Fill, Fill, Size Auto |
| Wrap Box | One per child along its line; lines wrap at the box's width (or height) | Fill, Fill |
| Overlay Box | The box's rectangle less its Content Padding | Left, Top |
| 2D Panel, 2D Texture, 2D Material, 2D Background Blur, Post-Processing Panel | The parent's rectangle less its Content Padding | Fill, Fill |
| 2D Button, an actor with a 2D Button, or a 2D Panel with an empty 2D Button on or beside it | The button's rectangle less its Content Padding | Center, Center |
| Form controls | The control's rectangle less its Content Padding | Center, Center |
| Size Box, Safe Area | The box's rectangle less its Content Padding | Fill, Fill |
| Scale Box, Mask Panel | The box's rectangle less its Content Padding | Center, Center |
| Grid Panel | The cell at the child's Row and Column (and spans) | Fill, Fill |
| Uniform Grid | The cell at the child's Row and Column | Left, Top |
| Virtualized List, Virtualized Grid | One item cell per generated item | Items are centred at their own size |

- **Fill** sets the child's size, never stretches it: a 2D Text or 2D Rich Text gets that width (and its height follows the lines the new width makes), a form control or painter its Width or Height, a joystick the radius of the smaller side, and a panel, button, texture or material its size. A child smaller than its cell is resized the same way.
- A 2D Text or 2D Rich Text with **Auto Wrap Text** off is never resized: it keeps the size of its lines, its alignment places it (Fill centres it), and it may run past its parent's edges; [Clipping](#clipping) decides whether that part shows. With its **Overflow Policy** set to **Clip** or **Ellipsis**, it takes its cell's size like any other child, but its lines still do not wrap: what runs past that size is cut off or ends with "…" ([2D Text](../components/2d-text.md#overflow-policy)).
- A text's **Min Desired Width** raises the width it asks for. Unlike **Min Width** in Size Limits, it never stops a cell or a Fill from giving the text less.
- Along a Vertical, Horizontal or Scroll Box, an Auto child keeps the size it asks for even when the box is shorter: only its width (in a Vertical Box) or height (in a Horizontal Box) is limited to the box. Alignment along the stack only matters for a Fill child, whose cell can differ from the child.
- **Size Limits** apply after the cell: a **Min Width** or **Min Height** larger than the cell keeps the child that large, past its parent's edges.
- A content-sized box gives its Fill children the size they ask for; given more room, they share the extra.
- **Reset** on a Slot row goes back to the parent's default.
- An actor dropped on a Uniform Grid or Grid Panel in the **Outliner** takes the next free cell.
- Layout does not measure what a Sprite, a Tilemap, a Particle or a 3D Text draws: in a box, one takes next to no room or none, so a row of them piles up. Use 2D Textures and 2D Materials there.
- A Scale Box lays its content out at its own size, then draws it scaled, so text keeps its line breaks and taps follow what is drawn.

### Size, size limits and Size to Content

- A placed panel, button, Background Blur or Post-Processing Panel has no size of its own, as a Border or Button in Unreal: it is its children plus its **Content Padding**, and an empty one is just its Content Padding (0 × 0 without it), whatever its scale. Its stored scale and its Size to Content setting are not read while it is placed, and its card and **Layout** section have no Size to Content row. To give one a fixed size, set its **Size Limits** (**Min Width** and **Min Height**, with the Max limits to stop it growing past them), put it in a [2D Size Box](../components/2d-size-box.md), or give it a **Fill** alignment so its cell sizes it.
- A placed texture or material keeps its own size, like an Image in Unreal: a texture its pixels times its scale, a material its scale.
- A placed panel, button, texture or material shows its **Size** (width and height in pixels) in a **Size** group instead of Scale. Where a Fill alignment, its content or Size to Content sets that size, that axis cannot be edited: it shows the size the layout gives the element and says what sets it (**Fill sets the width**, **Content sets the size**), so a placed panel's Size always shows what draws and is never edited. It follows every edit that changes the layout, such as a sibling growing. Several selected elements with different laid-out sizes show **Mixed Values**. If the layout sets that size for only some of them, the row still cannot be edited and says **Layout sets the width** (or height).
- The same goes for an element's own size settings that a Fill slot sets: a 2D Text's **Wrap Width** and **Wrap Height** (in pixels) and a form control's or painter's **Width** and **Height**, and a joystick's **Background Radius**. A placed 2D Text is always as high as its lines (unless a Fill sets its height), so its **Wrap Height** row cannot be edited and shows that height; its **Wrap Width** stays the widest its lines may run.
- **Size Limits** sets **Min Width**, **Max Width**, **Min Height** and **Max Height**, in pixels; leave one empty for no limit. They limit the size the element asks for and the size its parent gives it: Max wins over Fill, and Min wins over Max. They do not limit an element its [anchors](#canvas-and-anchors) stretch. Those of a Class's root component apply to every actor of the Class, except where the actor sets its own.
- An element that places children shows its container rows under **Layout**. **Content Padding** is the space kept between its edges and its children, in pixels (layout boxes have their own Content Padding setting). It is the container's padding, for all its children; each child's slot **Padding** adds space around that child alone, so an element that is both a child and a container shows both rows. A free panel, button, Background Blur or Post-Processing Panel, and a texture or material anywhere, can turn on **Size to Content**: it takes the size of its children and Content Padding instead of its own Width and Height (its **Size** shows that size, cannot be edited and says what sets it, as on an axis a Fill slot sets), so a button grows and shrinks with its label, also when a script changes the text. A free one stays where its Position puts it, centred there, and has no resize handles in the viewport; a placed texture or material asks its parent for that size, and a Fill slot or a smaller cell can still give it another.
- A new 2D Button or 2D Panel, placed from **Place Actors** or added with **Add Component**, starts with Size to Content on, which matters while it is free. Until it holds something, a free one keeps its own size, with its resize handles and an editable **Size**. That size, and the Offsets stretching **Anchors** derive from it, give way to its content as soon as it holds something; while it is empty the Size row's tooltip says so. Turn Size to Content off to keep a size you set.
- An actor and the panel, button, texture or material at its top are one element: its **Content Padding** and Size to Content rows under **Layout** and the ones on that component's card are the same settings. Content Padding insets its child actors and the components attached beneath that component alike, and Size to Content sizes the element to both. Other elements at the root of the actor's Class are not part of it: they keep their own size and place beside it, as the Prefab viewport shows them. Placed, an actor whose top component is a panel, button, Background Blur or Post-Processing Panel is that content plus Content Padding, with no Size to Content row on either.
- A [2D Rich Text](../components/2d-rich-text.md) with **Size to Revealed** asks for the size of its revealed part while it reveals, so a Size to Content button around it grows as the letters type out.

### Clipping

A child can draw outside its parent: a title longer than its panel, or a child pushed past the edge by its slot Padding. The **Clipping** row under **Layout** decides whether it shows there, as Unreal's widget Clipping does.

| Setting | Description |
| --- | --- |
| Inherit | Does what the container holding this one does. A container at the top, inside no other, allows overflow. Default. |
| Allow Overflow | Children may draw outside this element. |
| Clip | Everything this element holds, its children and everything inside them, draws only inside its rectangle, like a mask: a title longer than the panel is cut off at the panel's edges. |

- When the row is **Inherit**, the row is slightly greyed and says what it inherits: **Inherits Clip** or **Inherits Allow Overflow**. So an Inherit button inside a Clip panel clips its own label to the button.
- Clip cuts at the element's whole rectangle; its **Content Padding** only places the children and does not move the edge.
- The element's own panel, texture or material is never clipped by its own setting.
- Clips add up: inside a Clip panel, a child set to **Allow Overflow** still cannot draw outside that panel. It only adds no clip of its own.
- Clipping never changes a size or a place: Size to Content, Fill, scroll limits and the layout stay the same, whatever the setting.
- What is clipped away cannot be tapped or clicked, in the game or in the editor: a tap there selects what is visibly there instead, and a selection box picks an element only if it covers some of its visible part. Selected, for example from the **Outliner**, a child keeps its whole selection outline, even where its drawing is cut off.
- A render transform moves what draws, not the clip: a Clip element with a render transform still clips to its untransformed rectangle.
- Panels, buttons, textures, materials, Background Blurs, Post-Processing Panels, form controls, and Vertical, Horizontal, Overlay, Size, Scale and Wrap Boxes, Uniform Grids, Grid Panels and Safe Areas have the row. A layout box shows it on its component card. A [2D Scroll Box](../components/2d-scroll-box.md), [2D Mask Panel](../components/2d-mask-panel.md), [2D Virtualized List](../components/2d-virtualized-list.md) or [2D Virtualized Grid](../components/2d-virtualized-grid.md) always clips and has no row; a container set to Inherit inside one of them, or inside an actor with a [2D Mask](../components/2d-mask.md), clips.
- Scripts read it with [Get Layout Container](../scripting/class/get-layout-container.md) and change it with [Set Clipping](../scripting/class/set-clipping.md).
- A 2D Text or 2D Rich Text clips its own letters with its **Overflow Policy** instead: **Clip** cuts them at the text's box, and **Ellipsis** ends a line that does not fit with "…" ([2D Text](../components/2d-text.md#overflow-policy)).

### Editing placed elements

- A placed element's **Inspector** shows its Slot, Size and Size Limits rows, and a container's Content Padding, Size to Content and Clipping, together under **Layout**, then Z-Order, and no Position, Rotation or Scale.
- With several elements selected, a **Padding** field shows each side they share and a dash (**—**) on each side where they differ, such as `12, —, 0, —`. The fields per side show the same dash, and `—+1` there adds 1 to each element's own value. Typing four values sets those sides on every element; a side left as the dash (or typed as `-`) keeps each element's own value. One or two values set every side.
- In the viewport such a child shows only an outline when selected: it has no handles and cannot be dragged, since its parent places and sizes it. A placed element smaller than 24 pixels on screen, such as an empty panel or button that is 0 × 0, shows a 24-pixel outline centred where it sits and can be tapped there; this changes nothing in its layout or in the game. Tapping it still selects, and dragging over it pans or, after a hold, selects with a box. With free actors selected too, the box and its handles act on the free ones and the placed ones keep just their outline. **Drop** leaves placed children where they are. While you resize the parent, its children are laid out again at each step.
- Moving a child out of its parent in the **Outliner** gives it back its own position. A script's **Set Actor Location** on such a child has no lasting effect: the parent places it again.
- A 2D component's card in the **Inspector** starts with its **Layout** section: the Slot rows its parent offers, its Size Limits, and, on a panel, button, texture, material, Post-Processing Panel or form control that holds children, its Content Padding, Size to Content (not on a placed panel, button, Background Blur or Post-Processing Panel) and Clipping. The section shows only when it has rows. The component's own settings follow under its type name, such as **2D Rich Text**, then its **Render Transform**. A layout box's own section holds its Width and Height Mode, Gap, Content Padding, Opacity and Clipping. Copy and Paste on a card copies the component's own settings; the target keeps its Layout section. The Layout rows are part of the Class, so placed instances follow the Class until you change them there. In the **Prefab** viewport a placed component shows only an outline too.
- Scripts read and change all of this on a Scene Layer actor or a 2D component with [Get Layout Slot](../scripting/class/get-layout-slot.md), [Set Slot Alignment](../scripting/class/set-slot-alignment.md), [Set Slot Padding](../scripting/class/set-slot-padding.md), [Set Slot Size](../scripting/class/set-slot-size.md), [Set Slot Cell](../scripting/class/set-slot-cell.md), [Set Slot Fill Empty Space](../scripting/class/set-slot-fill-empty-space.md), [Get Layout Container](../scripting/class/get-layout-container.md), [Set Container Padding](../scripting/class/set-container-padding.md), [Set Size to Content](../scripting/class/set-size-to-content.md), [Set Clipping](../scripting/class/set-clipping.md), [Get Size Limits](../scripting/class/get-size-limits.md) and [Set Size Limits](../scripting/class/set-size-limits.md), in pixels as the **Inspector** shows them. The layer is laid out again after each change.
- In Play, text is measured from the same fonts the game draws with, so a layer lays out as it does in the editor.

### Wrap With and Replace With

Open the menu of an actor in the **Outliner**, or of a 2D component in a Scene Layer Actor Class's **Prefab** component tree, to change the hierarchy around it as in Unreal's UMG designer. Both menus list the containers by their **Add Component** group: **2D Panel** and **2D Button** under Common, then the layout boxes (**2D Vertical Box**, **2D Horizontal Box**, **2D Overlay Box**, **2D Size Box**, **2D Scale Box**, **2D Wrap Box**, **2D Uniform Grid**, **2D Grid Panel**, **2D Scroll Box** and **2D Safe Area**). Each is one step to **Undo**.

**Wrap With** puts the selected elements into a new container. The selection must share one parent; otherwise the menu says why and its entries are greyed. The container goes where the first selected element was, in the same parent and order, and takes that element's slot (alignment, padding, size, grid cell), position and **Z-Order**. The selected elements move into it in their order and start from the container's default slot; in a Uniform Grid or Grid Panel each takes the next free cell. Each keeps the depth it drew at: its Z-Order now counts from the container's, so the first one's becomes 0. Free actors you wrap lose their own position: the container places them now. The new container is selected.

A new box is sized by its content (**Width Mode** and **Height Mode** Content), so a Vertical Box around one element hugs it; a Scroll Box keeps a fixed size along its scroll direction. A Vertical, Horizontal or Wrap Box you place or add into a Scroll Box is sized by its content along the scroll direction too, so it scrolls ([2D Scroll Box](../components/2d-scroll-box.md)). A 2D Size Box is always its content, and a 2D Panel or 2D Button is sized by its content when placed.

**Replace With** shows on a container that holds children and lists the other containers. It changes the container's type in place: its name, place, slot, size, **Visibility**, **Size Limits**, **Render Transform** and children stay. Settings both types have carry over (**Content Padding**, **Gap**, **Width** and **Height** and their modes, **Clipping**); the others start from the new type's defaults. A container with a size of its own keeps it: the **Size** of a 2D Panel or 2D Button becomes the **Width** and **Height** of a box or the overrides of a Size Box, and the other way round, and one its content sizes stays sized by its content. A 2D Panel or 2D Button is also sized by its content when the box before it was so along one axis, and always inside another container. Each child keeps the slot settings its new parent has: alignment and padding always, **Size** and **Fill Weight** between Vertical, Horizontal and Scroll Boxes, cells between grids. Children moving into a grid from another kind of container take the next free cells.

- Wrapping a placed Class instance in the **Outliner** works as for any actor. A container that comes from the actor's Class cannot be replaced there: change it in the Class.
- In a Class, components inherited from a parent Class cannot be wrapped or replaced.
- Wrapping an actor that sits directly on the layer gives the container its anchors and **Alignment** ([Canvas and anchors](#canvas-and-anchors)); the wrapped actor no longer needs them.

## Render Transform

Every Scene Layer actor has a **Render Transform** group in its **Inspector**, below its transform and Slot rows, and every 2D component card but those of the 2D Spacer, 2D Mask and 2D Focus Target, which draw nothing, has its own **Render Transform** group with the same rows. A render transform changes only what is drawn, as a material or shader would: the element and everything attached to it draw moved, turned, scaled or slanted, while its place and size stay as they were.

| Setting | Description |
| --- | --- |
| Translation | Moves the drawing, in layer units (the same unit as Position), along the element's own axes. Default 0, 0. |
| Rotation | Turns the drawing, in degrees; positive turns counter-clockwise, as Rotation does. Default 0. |
| Scale | Scales the drawing. Default 1, 1. |
| Shear | Slants the drawing, in degrees, as Unreal's widget Shear does: a positive **X** slants the bottom edge to the right and the top edge to the left, a positive **Y** slants the right edge down. Each angle is limited to ±89. Default 0, 0. |
| Pivot | The point the drawing scales, slants and turns about, as a fraction of the element's drawn rectangle: 0, 0 is its top-left corner, 1, 1 its bottom-right. Default 0.5, 0.5, the centre. |

The values apply in this order around the pivot: Scale, then Shear, then Rotation, then Translation. A point at offset *x*, *y* from the pivot moves to *x′ = x − tan(Shear X) · y*, *y′ = y − tan(Shear Y) · x* by the shear.

- Nothing else sees it: slot placement, sizes, Fill, layout boxes, scroll limits, a Desired canvas's size, focus, physics and the location, rotation and scale scripts read all use the untransformed element.
- Taps and clicks hit the untransformed rectangle too. A button drawn moved away by its render transform still answers where it would be without it, and not where it is drawn. In the editor, selecting and the selection box use that rectangle as well.
- An actor's render transform carries everything attached to it, its components and child actors, which add their own on top. A component's render transform moves only that component and the components attached beneath it.
- A layout box component (Vertical, Horizontal, Overlay and Scroll Box, Mask Panel, Safe Area, Virtualized List and Grid) draws nothing itself: its render transform moves everything it holds as one, about the box's own rectangle (Pivot is a fraction of the box). That is the components attached beneath it and, for the actor's own box, the child actors it places, every item of a virtualized list or grid included. What it holds adds its own render transform on top, and a box inside a box adds the inner box's. A child actor follows only the boxes it is placed in, never a visual component's render transform.
- A [2D Scroll Box](../components/2d-scroll-box.md), [2D Mask](../components/2d-mask.md), [2D Mask Panel](../components/2d-mask-panel.md) or a container set to [Clip](#clipping) still clips its contents to its own untransformed rectangle, also when it has a render transform itself: clipping never turns or slants.
- A [Post-Processing Panel](../components/post-processing-panel.md) whose actor, or an actor above it, has a render transform draws its processed picture moved, turned, scaled and slanted as one with its content: the effect covers the transformed rectangle. The panel component's own **Render Transform** transforms the same picture: everything on its actor and under it, about the panel's rectangle.
- Actors with 3D meshes on a layer are moved, turned, scaled and slanted the same way on the layer's plane.
- A negative Scale that mirrors the element does not mirror its render transform: Rotation still turns counter-clockwise on screen, and Pivot 0, 0 is still the top-left corner as the element is drawn.
- Scripts read and change it with [Get Render Transform](../scripting/class/get-render-transform.md), [Set Render Transform](../scripting/class/set-render-transform.md), [Set Render Transform Translation](../scripting/class/set-render-transform-translation.md), [Set Render Transform Rotation](../scripting/class/set-render-transform-rotation.md), [Set Render Transform Scale](../scripting/class/set-render-transform-scale.md), [Set Render Transform Shear](../scripting/class/set-render-transform-shear.md) and [Set Render Transform Pivot](../scripting/class/set-render-transform-pivot.md), on a Scene Layer actor or one of its components, and animate it with [Tween Render Transform Translation](../scripting/class/tween-render-transform-translation.md), [Tween Render Transform Rotation](../scripting/class/tween-render-transform-rotation.md), [Tween Render Transform Scale](../scripting/class/tween-render-transform-scale.md) and [Tween Render Transform Shear](../scripting/class/tween-render-transform-shear.md). A change from a script never lays the layer out again, so animating it is cheap.
- An actor's render transform belongs to the placed actor, like its Slot rows; a component's is part of the Class, so placed instances follow the Class until you change it there.

## Canvas size and scaling

Layer units are pixels of the project's design resolution: an actor at X 0 and one at X 1 are one pixel apart, and positions, sizes, slot Padding and Content Padding, box sizes and gaps, Size Limits, form control, painter and joystick sizes, scroll offsets (**Scroll X** and **Scroll Y**) and the **Canvas** offsets on a layer are all pixels, like [2D Text](../components/2d-text.md) sizes. **Pixels per Unit** (**Project Settings > Game > 2D**) converts only a scene's world units and has no effect on layers. A 2D Texture with no Texture, a 2D Material, and a free 2D Panel, 2D Button or 2D Background Blur at scale 1 are 100 × 100 pixels; placed inside another element, a panel, button, Background Blur or Post-Processing Panel has no size of its own and is its content plus its **Content Padding**. The canvas size sets how many pixels the layer is designed for:

| Canvas Size | The canvas |
| --- | --- |
| Fullscreen | The project's design resolution: **Custom Resolution** (**Project Settings > Rendering**) when it is on, otherwise 1920 × 1080. A 1920 × 1080 project's canvas is 1920 × 1080 layer units, and a 320 × 180 pixel-art project's is 320 × 180, so a 12 px font is 12 game pixels tall. |
| Desired | The bounds of everything the layer draws. The orange frame wraps the content, and the game measures it again whenever the content moves, changes size, appears or disappears. With nothing to draw, it is the Fullscreen canvas. |
| Custom | **Custom Size** in pixels. |

**Root Pivot** picks which point of a Fullscreen or Custom canvas sits on the layer's origin: with **Top Left**, an actor at 0, 0 is at the canvas's top left corner and the canvas extends right and down. A Desired canvas stays where its content is.

In the game, **Canvas Scaling** decides how the canvas reaches the screen:

| Canvas Scaling | In the game |
| --- | --- |
| Fit to Screen | The canvas is scaled to fill the screen without stretching. When the screen's shape differs from the canvas, the extra space appears at the sides (or top and bottom), and the **Root Pivot** says where: with **Center** the canvas is centred, with **Top Left** it stays in the top left corner. |
| True Pixel Size | The canvas shows at its own size, one canvas pixel per pixel of the design resolution, with its **Root Pivot** at the same point of the screen: **Center** puts it in the middle of the screen, **Top Right** in the top right corner. A 400 × 300 Custom canvas covers 400 × 300 game pixels, whatever the screen size. |

A Fullscreen canvas always fills the screen at one canvas pixel per design pixel, so both scalings show it the same way. On a high-density screen, or a window larger than the design resolution, a pixel means a pixel of the design resolution scaled to the window, not a device pixel. With Custom Resolution, **Pixelated** upscaling and no **Black Bars**, the extra rows and columns the view gains show more of the layer, at the same size. With **Pixelated** upscaling, layers enlarge with the game by default; turn on **Native Resolution Scene Layers** in **Project Settings > Rendering** to draw them at the screen's full resolution over the pixelated world, keeping the same layout in design pixels ([Sharp Scene Layers over pixel art](../graphics/index.md#sharp-scene-layers-over-pixel-art)).

Whenever the screen shows more than the canvas, each element's [anchors](#canvas-and-anchors) decide whether it stays put or follows a screen edge.

## Canvas and anchors

You lay the layer out on its canvas; anchors decide what each element follows when the screen is a different shape. The layer itself is the canvas: every actor that sits directly on it (one with no parent) has a **Canvas** group in the **Inspector**'s **Layout** section. An actor inside another element follows its parent instead.

An element's **Position** and size are where it sits on the canvas as you see it in the editor. Dragging, resizing, the **Inspector** and **Set Actor Location** all change that place on the canvas. When the game's screen is wider, taller or larger than the canvas (another aspect ratio, a **Fullscreen** canvas on a different window, a canvas at **True Pixel Size**), the anchors move or stretch the element from there:

- **Anchors** picks one of sixteen presets: a point (a corner, an edge's middle or the centre), a stretch along the top, middle or bottom, or down the left, middle or right, or **Fill**. Choosing a preset changes only the anchor: the element stays where it is on screen. **Anchor Min** and **Anchor Max** show the same anchors as fractions of the canvas from its top-left corner, and you can type any values.
- At a **point** anchor the element keeps its distance from that point of the screen, at its own size. An element anchored to the bottom-right corner stays the same distance from the screen's bottom-right corner.
- On an axis where **Anchor Max** is larger than **Anchor Min**, the element **stretches**: both its edges keep their distance from their anchor lines, so it grows or shrinks with the screen. A top bar anchored left to right spans every screen width.
- Only elements the layout can size stretch: panels, buttons, textures, materials, texts, boxes, form controls, painters and joysticks. A Sprite, Tilemap, Particle, mesh or an actor that only groups others follows the middle of its anchors as a point; the **Anchors** row says so.
- Changing the anchors keeps the element where it is on the canvas.
- An element without anchors follows the canvas's **Root Pivot** point, which keeps it where it was designed.
- A group actor (one that draws nothing) with anchors carries everything inside it.

The **Canvas** group also shows the numbers the anchors give, in pixels: at a point anchor **Offset X** and **Offset Y** (from the anchor point to the element's **Alignment** point, Y counted downward), on a stretched axis **Offset Left** and **Offset Right** (or **Offset Top** and **Offset Bottom**), the distances from the anchor lines in to the element's edges. Editing them moves or resizes the element on the canvas. **Size** in the same section is its size.

**Alignment** is the point of an element its **Position** names, as fractions of its own rectangle from its top-left corner: 0.5, 0.5 (the default) is its centre. It is the point that stays put when the element's content resizes it, so a **Size to Content** panel with **Alignment** 0, 0 grows right and down. Changing **Alignment** in the **Inspector** keeps the element where it is.

A **Desired** canvas is measured from its content, so its anchors move nothing. Neither does a layer shown by a [Layer Component](../components/layer-component.md), whose view is always its canvas.

### Preview Size

**Preview Size** in a Scene Layer's viewport toolbar shows the layer on another screen shape: **Canvas** (the design canvas, the default), **16:9**, **16:10**, **4:3**, **21:9**, **3:2**, **9:16** (any screen of that shape) or **Custom**, a screen of exactly that many pixels. It changes nothing on a layer whose canvas size is **Desired**. The viewport lays the layer out as the game would on that screen, frames what the game would show there beside the orange canvas, and marks the selected element's anchors. As in the game, the frame is in pixels of the project's design size and not of the screen: a **Fullscreen** canvas on an 844 × 390 phone shows 2337 × 1080 of a 1920 × 1080 design. With **Black Bars** on, every screen shows the design size's shape. You can move, resize and turn elements in any preview as on the canvas: an element follows the pointer where it is shown and stays exactly where you drop it, snapping to what you see. Haptic stores where that puts it on the canvas, so **Canvas** then shows it at the matching place: a bottom-right anchored button dragged 20 pixels from the screen's corner is 20 pixels from the canvas's corner. Dragging an edge of a stretched element changes its distance from the anchors on that side. The **Inspector**'s **Canvas** offsets are the same whatever the preview. The choice belongs to the open tab and is never saved.

### Anchors from scripts

[Get Canvas Slot](../scripting/class/get-canvas-slot.md), [Set Canvas Anchors](../scripting/class/set-canvas-anchors.md) and [Set Canvas Alignment](../scripting/class/set-canvas-alignment.md) read and change an element's anchors and **Alignment**.

Scripts work with an element's place on the canvas, whatever the screen's shape. [Get Actor Location](../scripting/class/get-actor-location.md), [Get Actor Scale](../scripting/class/get-actor-scale.md) and [Get Actor Transform](../scripting/class/get-actor-transform.md) read it, and [Set Actor Location](../scripting/class/set-actor-location.md), tweens and Timelines write it; the anchors then move or stretch the element for the screen. So setting the location you read plus an offset moves the element by exactly that offset, and a stretched element's scale reads its size on the canvas. [Get Canvas Position](../scripting/class/get-canvas-position.md) reads where the element is on the screen: the centre and size of its laid-out rectangle.

The **Simulation Inspector** shows and edits the same place on the canvas while the game runs, as the editor's **Inspector** does, and a physics body moves the element from wherever the anchors put it. When the screen changes, the body goes with its actor and keeps its velocity.

Actors inside such an element keep their own location relative to it. World positions of what it holds, its child actors and its components (such as [Get Component World Location](../scripting/class/get-component-world-location.md) reads), are where they are drawn, the anchors' move included.

#### Convert between the two places

[Canvas to Drawn Location](../scripting/class/canvas-to-drawn-location.md) turns a place on the canvas into where the screen draws it for an element, and [Drawn to Canvas Location](../scripting/class/drawn-to-canvas-location.md) turns it back.

For example, on a canvas 1600 pixels wide an element at 600, 300 is anchored to the top-right corner. On a screen 3200 pixels wide in the same units it is drawn 800 pixels further right:

- **Get Actor World Location** returns 600, 300.
- **Canvas to Drawn Location** of that returns 1400, 300: where its physics body is, and where the world locations of its child actors and components count from. A trace started there hits the body.
- **Get Distance to** from an actor at the centre returns 1432, the distance to 1400, 300. The element's own location is 671 away.
- To move the element to 1000, 300 on the screen, pass that to **Drawn to Canvas Location** and the result, 200, 300, to **Set Actor Location**.

## Show a layer in the game

- **With a scene**: in the scene's **Scene Settings**, tap **Add Layer** under **Scene Layers**, pick the asset, and set **Z-Order**. While its switch is on, the layer appears when the scene loads and goes away when the scene unloads. When the game leaves the scene with [Change Scene](../scripting/class/change-scene.md), the layer keeps running while the new scene's files load. Then the layer and its actors stop ticking, and they are removed; the **Event On Actor Destroyed** of each actor still runs.
- **From a script**: [Create Scene Layer](../scripting/class/create-scene-layer.md) adds a layer and returns it. It stays, and keeps running, across [Change Scene](../scripting/class/change-scene.md) until [Remove Scene Layer](../scripting/class/remove-scene-layer.md) or [Clear Scene Layer](../scripting/class/clear-scene-layer.md).

Layers with a higher **Z-Order** draw on top, take taps first and own keyboard and gamepad focus. At the same Z-Order, the layer created later is on top for all three: drawing, taps and focus. [Set Scene Layer Z-Order](../scripting/class/set-scene-layer-z-order.md) reorders a layer while the game runs, and [Get Scene Layer Z-Order](../scripting/class/get-scene-layer-z-order.md) reads it. The same asset can be shown more than once.

- **From an actor**: a [Layer Component](../components/layer-component.md) shows a layer, or one Scene Layer Actor Class, on a panel in the world or on screen at its actor, such as a sign or a nameplate. It has its own copy, created and removed with its actor; Remove and Clear Scene Layer leave it alone.

## Move the layer camera

Each layer shown in the game has its own 2D **Layer Camera**, separate from the scene's camera and from other layers. It starts centred on **Camera Location** at its normal size; scripts can pan, turn and zoom it, for example to scroll a map or a level-select screen.

Get it with **Get Layer Camera**: on the layer in its own script, on one of its **Scene Layer Actors** (their own layer's camera), or on the layer that [Create Scene Layer](../scripting/class/create-scene-layer.md) returns. The [Scene Camera Manager](../scripting/class/get-scene-camera-manager.md) never returns a layer's camera.

| To | Use, on the Layer Camera |
| --- | --- |
| Pan | **Set Camera Location**, **Add Camera Offset**, [Tween Layer Camera Location](../scripting/class/tween-layer-camera-location.md) |
| Turn | **Set Camera Rotation**, [Tween Layer Camera Rotation](../scripting/class/tween-layer-camera-rotation.md) |
| Zoom | **Set Camera Zoom**, [Tween Layer Camera Zoom](../scripting/class/tween-layer-camera-zoom.md) |
| Read it | **Get Camera Location**, **Get Camera Rotation**, **Get Camera Zoom** |

The members work as for the scene's own camera; see [Script the camera](../graphics/cameras.md#script-the-camera).

- Everything on the layer moves with its camera, including anchored elements. Anchors place content around the design canvas whatever **Camera Location** is. To keep a HUD still over a moving layer, put the HUD on another layer with a higher **Z-Order**.
- Taps, buttons, scroll boxes, form controls, joysticks and [Project Cursor to Scene](../scripting/class/project-cursor-to-scene.md) follow the moved, turned or zoomed view.
- While the camera is turned, a [2D Scroll Box](../components/2d-scroll-box.md) or [2D Mask](../components/2d-mask.md) clips to the smallest upright rectangle on screen that contains it.
- The moved camera is not saved. Every layer starts again at **Camera Location** each time it is shown, and a Scene Layer open in the editor always shows that starting view.
- Once the layer is removed, its Layer Camera is no longer valid.

## Buttons and pointer events

An actor receives pointer events only after you add a **2D Button** to it. It then gets [Event On Click](../scripting/class/event-on-click.md), [Event On Press Start](../scripting/class/event-on-press-start.md), [Event On Press End](../scripting/class/event-on-press-end.md), [Event On Mouse Enter](../scripting/class/event-on-mouse-enter.md) and [Event On Mouse Leave](../scripting/class/event-on-mouse-leave.md). These fire for touch as well as the mouse. A button that holds a label or other content takes them on its own rectangle; an empty one uses the actor's visual (a 2D Texture, Panel or Text, for example) as its tap area. A button can also draw a User Interface Material of its own for each state (Normal, Hovered, Pressed, Disabled, Focused), and **Is Enabled** turns it off, with everything it holds ([2D Button](../components/2d-button.md#is-enabled)).

A finger reaches buttons and form controls on at least 44 points of the screen across, so a smaller one reacts a little outside its rectangle, also where it stands on a panel that blocks taps. A tap on a button or form control always goes to that one, and a tap between two goes to the nearer. A mouse or pen has to be on it. With a mouse, only the left button presses them; the others are left to the game.

To keep taps and keys away from the game while a menu is open, or away from the layers during play, use [Set Input Mode](../scripting/class/set-input-mode.md): **Layers Only** gives input to Scene Layers alone, **Scene Only** silences Scene Layer controls (buttons, form controls, scroll boxes, joysticks and focus) while every script keeps its input, and **Scene & Layers** (the start of every Play session) gives it to everything.

## Keyboard and gamepad focus

**2D Button** and the form controls can take focus; add **2D Focus Target** to make anything else focusable. Each one has **Focus Enabled**, **Initial Focus** and **Focus Up**, **Focus Down**, **Focus Left** and **Focus Right** (Automatic picks the nearest element in that direction; elements that overlap sideways are in line, whatever their widths). On a [2D Slider](../components/2d-slider.md), [2D Range Slider](../components/2d-range-slider.md), [2D Numeric Input](../components/2d-numeric-input.md) or closed [2D Dropdown](../components/2d-dropdown.md), left and right change the value and up and down move the focus; a **Vertical** slider swaps the two.

**Project Settings > Focus Navigation** turns the system on or off and sets **Navigation Input** (an Input Axis), **Activate Input** (an Input Action), **Repeat Delay** (0.4 s), **Repeat Interval** (0.1 s) and **Wrap Navigation**. The two repeat times are real seconds, whatever the game's Time Dilation. Without inputs, the arrow keys, <kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd>, the D-pad and the left stick move focus, and <kbd>Enter</kbd>, <kbd>Space</kbd> or the bottom face button activates.

While nothing has the focus, none of these keys and buttons does anything on a layer, nor does <kbd>Tab</kbd>: a direction only moves a focus that is there, also with a **Navigation Input** of your own. So a player who walks and jumps under a HUD never clicks a button of it. A direction that is held as a menu opens moves nothing in it until the player lets go and pushes again. An element gets the focus in one of these ways:

- **Initial Focus**, as its layer becomes active, or the **Set Focus** function. Use one of the two for every menu: without it, a keyboard or gamepad cannot reach the menu.
- A click or tap on the element. It keeps the focus afterwards, so the next <kbd>Space</kbd> or <kbd>Enter</kbd> clicks a HUD button again. To prevent that, turn off **Focus Enabled** on the button, or call **Clear Focus** in its [Event On Click](../scripting/class/event-on-click.md).

In these cases nothing has the focus, so a keyboard or gamepad cannot reach the menu. Call **Set Focus** in each:

- The element with the focus, or a 2D Button that holds it, is turned off, hidden or destroyed while its menu stays open. Set the focus on another element.
- A dialog on a layer above closes. The menu under it gets its focus back only through **Initial Focus**. If you opened the menu with **Set Focus**, call it again as the dialog closes.
- You show a menu in a layer that already shows something that can take focus, such as a panel in the HUD's layer. **Initial Focus** works only as a layer becomes active. Call **Set Focus** as you show the menu.
- The element with **Initial Focus**, or a 2D Button that holds it, is turned off as its layer becomes active, such as a Continue button without a saved game. No other element gets the focus. Turning this one on later gives it none either, unless nothing else in the layer can take focus. Set the focus on an element that is on.

<kbd>Tab</kbd> and <kbd>Shift</kbd>+<kbd>Tab</kbd> move the focus to the next and the previous element in order, so the game does not receive <kbd>Tab</kbd> while something has the focus. At any other time you can bind it like any other key.

Focus stays where it is while the player is in another app or window, or in the Debug Tools: a drag lets go, an open Dropdown list closes and a text edit is confirmed, and the next key goes on from the same element. An element that is hidden or destroyed meanwhile loses the focus.

Respond with [Event On Focus Enter](../scripting/class/event-on-focus-enter.md), [Event On Focus Leave](../scripting/class/event-on-focus-leave.md) and [Event On Focus Activate](../scripting/class/event-on-focus-activate.md). The **Set Focus** and **Clear Focus** functions move focus from a script, also to an element the same graph has just shown; with **Focus Navigation** off, nothing takes focus. A form control that cannot take focus still works by mouse and touch: it does not look focused, and the keys stay the game's, except while the player types in a text field. Focus alone does not start typing in a [2D Text Input](../components/2d-text-input.md): its **Begin Editing** function does.

## Scene Layer post-processing

Scene Layers share one list of post-process passes, made from post-process Materials as a [scene's passes](../graphics/post-processing.md#scene-passes) are. Edit it in **Project Settings > Rendering > Scene Layer Post-Processing**, or in the **Inspector** of any Scene Layer: both show the same list.

- With at least one enabled pass, every layer draws into one transparent image, in Z-Order. The passes run over that image once, and the result is blended over the world. The world itself is never changed by them.
- With no enabled pass, layers draw straight over the world, with no extra cost.
- The passes always run at full resolution; a pass has no **Scalable** switch.
- In the game the list starts as the project sets it. [Register Scene Layer Post-Processing](../scripting/class/register-scene-layer-post-processing.md) adds a pass and [Unregister Scene Layer Post-Processing](../scripting/class/unregister-scene-layer-post-processing.md) removes one. Changes last until the game stops: through scene changes, and while no layer is shown.
- To animate a project pass, copy its **Entry ID** (the **#** button beside its Material) and use [Get Post-Process Entry](../scripting/class/get-post-process-entry.md) with any Scene Layer as **Owner**.
- While passes are on, a [2D Background Blur](../components/2d-background-blur.md) blurs the layers beneath it but not the world, which the layers' image is blended over only afterwards.
- To post-process only part of a layer, such as one menu or icon, put it under a [Post-Processing Panel](../components/post-processing-panel.md). Its Material runs over what is inside the panel's rectangle first; these passes then run over everything, the panel's result included.

## Things to know

- In Play, the layer is never stretched. If the screen's shape differs from the canvas, such as on an ultra-wide monitor, the layer keeps its proportions and the extra space appears beside the canvas ([Canvas size and scaling](#canvas-size-and-scaling)). Anchor an element to keep it at a screen edge or corner, or to stretch it across ([Canvas and anchors](#canvas-and-anchors)).
- Layers draw after the world and its post-processing, so world effects never touch them. A [Layer Component](../components/layer-component.md) in World space is the exception: its panel is part of the world. In the editor a layer has a neutral mid grey background and shows no Scene Layer post-processing; in the game it is transparent.
- With [Scene Layer post-processing](#scene-layer-post-processing) on, layers blend their elements over what is beneath them just as without it: translucent edges, Additive glows and soft shadows look the same either way. A **Multiply** Material is the exception: then it only darkens, by the brightness of its color ([Multiply on Scene Layers](../assets/material.md#multiply-on-scene-layers)).
- Layers always draw at full quality: at the screen's full device resolution, with full texture detail, full model detail and full-resolution post-processing. With [Custom Resolution](../graphics/index.md#resolution-and-frame-rate) they draw at the design size instead in two cases: with **Pixelated** upscaling, unless **Native Resolution Scene Layers** is on, and with **Black Bars** and **Smooth** upscaling. [Scalability](../graphics/index.md#scalability) and the render scale change only the world behind them.
- A layer combines its elements into fewer draw calls without changing how it looks: elements that draw the same texture or the same Material share a draw call when nothing drawn between them overlaps them, whatever their position, rotation, scale, color, tint and opacity. Images up to 256 pixels on each side count as one texture, so icons, panels and sprites of different small images share a draw call too. The characters of a text share one as well, also when the text uses a Text Material. An element whose Material reads the size or the middle of its object, such as with **Object Position**, shares one only with elements of the same shape. A mirrored element (a negative scale on one axis), an element whose Material moves its vertices and a 2D Background Blur always draw on their own, and nothing drawn after a blur shares a draw call with anything drawn before it. The [Profiler](../debugging/profiler.md) can show far fewer draw calls for a layer than it has elements.
- With **Enable Physics** off, Rigid Bodies stay where scripts put them and no hit or overlap events fire. With it on, bodies in different layers, or in a layer and the world, never collide.
- Physics queries from a layer's scripts, such as [Line Trace](../scripting/class/line-trace.md), only see that layer.
- The location a script reads of an actor directly on the layer is its place on the canvas. The world locations of its child actors and components, distances between actors and physics bodies are where they are drawn, so a trace started from the actor's own location may start away from its body. [Canvas to Drawn Location](../scripting/class/canvas-to-drawn-location.md) gives the drawn place. See [Convert between the two places](#convert-between-the-two-places).

## Related

- [Scene Layer](../assets/scene-layer.md)
- [Input](../input/index.md)
- [Post-Processing](../graphics/post-processing.md)
