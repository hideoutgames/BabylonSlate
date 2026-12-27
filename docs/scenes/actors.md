# Actors

Actors are the objects in a scene. Each actor has a position, rotation and scale, and a list of components that give it its look and behaviour: a mesh, a light, a sprite, a collider.

## Place an actor

1. Tap **Add Actor** (**+**) in the **Outliner** toolbar, or press <kbd>Alt</kbd>+<kbd>A</kbd>. **Place Actors** pops up under the button.
2. Pick an entry:
   - **Actors** lists every built-in actor at once, in groups: Basic, Shapes, Lights, Environment, 2D, Water and Gameplay. The ones you placed last come first, under **Recently Used**. **Empty Actor** has no components, to add your own to or to use as a parent for others.
   - **Project** lists your project's Classes, Code, Prefabs, Models, Sprites, Tilemaps, Particle Systems, sounds and Water by folder. The buttons above them show one type at a time.
   - In a [Scene Layer](scene-layers.md#create-and-edit-a-layer), **Elements** comes first, with every built-in 2D element.
3. The actor appears in the middle of the viewport. In a 3D scene it lands on the first surface straight ahead (ground, a wall or another mesh) and rests against it rather than sinking in. Water keeps its surface at that spot. Where there is no surface, it stands on the grid. With neither within **Placement Trace Distance**, such as when you look at the sky, it is placed that far in front of the camera. In a Scene with a 3D physics world, a shape is solid from the start ([Physics](../physics/index.md#collision-without-a-rigid-body)).

To choose the spot yourself, drag an entry into the viewport: **Place Actors** steps aside, and the actor lands where you let go. Letting go outside the viewport places nothing. On a touch screen, where the list scrolls, drag sideways or hold the entry first.

Type to search everything at once. <kbd>Enter</kbd> places the highlighted entry, the best match until the arrow keys pick another. Type several words in any order. Search matches names, groups, descriptions and other common names (**floor** finds Ground), and for assets the type and folder.

**Place Actors** closes once you place something; turn on **Keep Open** (the pin) to place several in a row. Tap outside it or press <kbd>Esc</kbd> to close it. Until you close the project it reopens on the page you left it on, with the same asset type and **Keep Open**; Scenes and Scene Layers each keep their own.

To place a copy of an existing actor at a spot, drag its row from the **Outliner** onto the viewport: in 3D it lands on the surface or the grid under the pointer the same way. **Duplicate** and **Paste** keep copies where the originals are. A pasted actor keeps its name when no actor there has it; otherwise it is named as a duplicate, such as **Box Copy**. In a 2D scene or a Scene Layer, a dragged, duplicated or pasted copy keeps its **Z-Order** and a placed actor gets Z-Order 0, unless **Stack New 2D Actors** is on ([Draw order](../2d/index.md#draw-order)). Placing and resting is one Undo step. Turn this off, or change how far it looks (default 2500 units, 25 m), with **Place on Surfaces** and **Placement Trace Distance** in **Engine Settings > Viewport**.

## Place from the Assets window

In **Design** mode, the **Assets** window below the **Outliner** lists the Models, Actor Classes and Prefabs in your project and its plugins, as cards with thumbnails or as a list. In a [Scene Layer](scene-layers.md) it lists the built-in 2D elements first, under the same group headings as **Place Actors** (the list names each one's group), then Classes whose parent is **Scene Layer Actor**, then Models. Sprites and Tilemaps are listed once you turn them on.

- Search by name, type, folder or plugin, with several words in any order.
- **Filter > Asset Types** chooses which types are listed: turn off any of them, or turn on **Sprites** and **Tilemaps**. The window keeps your choice until you close the project.
- **Filter > Folder** shows one folder; turn off **Show Plugin Content** to hide plugin assets, which carry a puzzle-piece mark.
- Each filter you change shows as a tag under the search field. Tap a tag to undo it, or **Clear Filters** when nothing matches.
- **Sort** orders entries by **Name**, **Type** or **Folder**. The two buttons beside it switch between **Cards** and **List**.
- Select as in the **Outliner**: tap to select, hold <kbd>Mod</kbd> to add or remove an entry, or hold <kbd>Shift</kbd> to select a range from the entry you last picked without it. On touch, hold an entry and choose **Select** to add it to the selection.
- Drag an entry onto the viewport to place it where you let go: in 3D it lands on the surface or the grid under the pointer, as in [Place an actor](#place-an-actor). Dragging a selected entry places the whole selection, spread in a grid around that point, each resting on that surface. On touch, drag sideways toward the viewport to start at once; moving up or down scrolls the list, unless you hold the entry briefly first.
- Double-tap an entry, or tap **Place** under the list, to place at the centre of the viewport. In a Scene Layer with one box, grid, 2D Panel, 2D Background Blur, Post-Processing Panel or button (an image button too) selected, it goes inside that element instead (the entry's menu reads **Place In** and the container's name); dragging still places where you let go.
- A Sprite or Tilemap is placed as an actor with a [Sprite](../components/sprite.md) or [Tilemap](../components/tilemap.md) component already set to that asset.
- Hold or right-click an entry for **Place**, **Open** and **Show in Content Browser**.

Placing several entries is one step to undo, and the new actors become the selection. If you close the window, reopen it from **Windows > Assets**.

## Select actors

- Tap an actor in the viewport or the **Outliner**. Hold <kbd>Mod</kbd> or <kbd>Shift</kbd> while tapping to add to the selection.
- Turn on **Drag Select** (<kbd>B</kbd>) and drag a box. In 2D you can also hold, then drag.
- Locked actors cannot be picked in the viewport. Select them in the **Outliner**. Locking an actor removes it from the selection.

## Move, rotate and scale

Drag the gizmo handles, or type values in the **Inspector**. When several actors are selected, the gizmo moves them together and keeps their spacing. Each drag is one undo step. See [Scenes](index.md) for snapping, **Drop** and the gizmo tools.

## Organise the Outliner

| Action | How |
| --- | --- |
| Attach to a parent | Drag a row onto the middle of another row. The actor stays where it is and then moves with its parent. |
| Reorder | Drag a row to the top or bottom edge of another row. |
| Detach | Drag the row onto empty space in the tree. The actor stays where it is. |
| Group | Tap **New Folder** (<kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>N</kbd>), then drag rows into it. Folders only organise the list; the game ignores them. |
| Hide or lock | Select the actor, or point at its row, and use the eye and lock buttons on the row. They stay on the row of a hidden or locked actor. |
| Rename | Double-tap the name, press <kbd>F2</kbd>, or use **Rename** in the row menu. You edit only the name; the type after it stays. |
| Copy and paste | <kbd>Mod</kbd>+<kbd>C</kbd> and <kbd>Mod</kbd>+<kbd>V</kbd>, also between scenes in the same project. Attached children are copied too. Pasted into the same scene, a copy stays attached to the original's parent while that parent exists. |
| Duplicate | <kbd>Mod</kbd>+<kbd>D</kbd>, or **Duplicate** in the row menu. Both duplicate every selected actor; from the menu of a row that isn't selected, only that actor. Attached children are duplicated too, and each copy stays attached to the original's parent. The copies become the selection. |
| Delete | <kbd>Delete</kbd> or <kbd>Backspace</kbd>. Attached children are deleted too. |

The keys act on the selected actors while the **Outliner** or the viewport has keyboard focus: click a row, or pick an actor in the viewport, first. In an empty scene, click the Outliner or the viewport. They leave a text field you are typing in alone, and do nothing while you drag in the viewport.

Right-click or hold a row for its menu, or use **⋯** on the row. Opening it with a right-click or a hold on a row that isn't selected selects that row; on a selected row the selection stays, and **Copy**, **Duplicate** and **Delete** cover all of it. **Select** adds the row to the selection you had before, which is how you select several rows on touch, and **Deselect** takes the row out of the selection.

The row menu also has **Frame Selection**, which on a selected row shows every selected actor together, and, for actors made from one of your Classes, **Open Actor**.

An actor you have renamed shows its type after the name, in grey, such as **Wall (Mesh)** or **Bob (Hero)**: the Class it was made from, else its Prefab, else its main component. Names the editor gave, such as **Box 2** or **Point Light Copy**, show alone. When two actors share a name, the actor id follows, such as **Wall (Mesh) (wall-2)**. Searching the Outliner matches the name and the type.

Deleting with several actors selected, from the row menu or with <kbd>Delete</kbd>, offers **Delete This Object** (the row you opened the menu on, or the first selected actor for the key) or **Delete Selected**. Deleting a folder offers **Folder Only**, which moves its contents up a level, or **Folder and Contents**, which also deletes the actors listed in it and everything attached to them. All of these can be undone.

## Edit in the Inspector

Selecting an actor shows its **Name**, **Position**, **Rotation** (in degrees), **Scale**, **Visible** (on a Scene Layer, **Visibility**: see [Visibility](scene-layers.md#visibility)), **Locked** and its [Tags](../scripting/tags.md#actor-tags), which start as its class's. In a 2D scene, Position and Scale show X and Y, Rotation shows Z, and **Z-Order** sets which actors draw in front: a higher Z-Order is nearer the camera. Any whole number works; no Z-Order is hidden by the camera ([Draw order](../2d/index.md#draw-order)).

The link button beside **Scale** keeps the actor's proportions: while it is on, changing one axis scales the others by the same amount. If the axis you change is 0, the other axes take the same value. The **Scale** gizmo follows the link too: dragging its X, Y or Z handle scales the other axes by the same amount. In a [Scene Layer](scene-layers.md), the box around the actor keeps its proportions the same way. The link starts off. Each actor, component and collider remembers its own link on this device; it is not saved in the project.

Alignment settings, such as a 2D element's **Horizontal Alignment** or a text's **Alignment**, are a row of icon buttons; hover or hold one to see its name, and use the arrow keys to move between them. A faint button is the value an unset alignment follows. Padding, insets and a 2D Panel's Nine Slice Margin are one field with four values in the order Left, Top, Right, Bottom, such as `12, 0, 0, 8`, with the unit, such as px, at the end of the field. Type one value to set all four sides, two to set Left and Right and then Top and Bottom, or all four; any other entry is refused and the field keeps its value. The arrow beside the field opens a number field for each side.

A color, such as a light's **Color**, is a swatch and a hex field. Choose the swatch to open the [color picker](../editor/color-palettes.md#pick-a-color), where you can also use and save the project's [palette colors](../editor/color-palettes.md#use-palette-colors).

A field that follows a value set elsewhere, such as its class's or prefab's, the parent of a Material Instance or, in a scene's settings, the project's, is slightly greyed. Edit it and it keeps a value of its own: it gets its full color and a **Reset** button beside its name, which makes it follow again.

Use **Filter Properties** at the top to find a field by name. Right-click or hold a property for **Copy** and **Paste**, for example to give one actor another's **Position**; see [Editor tour](../start/editor-tour.md#scene-panels).

### Several actors

With several actors selected, the heading reads **N Actors** and the **Inspector** shows what they all have ([multi-selection](../start/editor-tour.md#scene-panels)):

- **Name**, **Position**, **Rotation**, **Scale**, **Z-Order**, **Visible**, **Locked** and **Tags**. A field whose values differ shows **Mixed Values**. Typing a name renames every selected actor. In **Tags**, picking a tag adds it to every selected actor, or removes it from all of them, and keeps each actor's other tags.
- One card for each kind of component that every selected actor has, such as **Mesh**. It shows the properties those components share and edits each actor's component. An actor with two components of that kind uses the first. Components that only some of the actors have are not shown.

Each edit applies to every selected actor as one undo step. In a number field, `Mixed Values+4` moves each actor from its own value. Renaming a card or using its remove button changes that component on every selected actor, and **+** adds the component you pick to each of them. Reordering and **Edit in Viewport** work on one actor at a time, as do a card's extra editors such as **Text** or **Bake NavMesh**.

The Scale link shows as on only when every selected actor is linked, and pressing it links or unlinks them all. Linked actors keep their own proportions; the others change only the axis you edit. The Scale gizmo and the Scene Layer box work the same way: dragging scales every selected actor on that axis, and linked actors also keep their own proportions. When every selected actor is linked, the whole selection scales together.

## Add components

1. Select an actor and tap **+** beside **Search components** in the **Inspector**. Type in **Search components** to find a component on a busy actor.
2. Search, or open a category. **Project** lists your Actor Component Classes and assets that bring their own component, such as Models and Sprites.
3. The component appears as a card. Tap its header to collapse it, double-tap its name to rename it, or use its remove button to delete it.

Right-click or hold a card's header for **Copy**, **Paste** and **Rename**. **Copy** takes every setting of the component and its Material Instance overrides. **Paste** is offered only on a component of the same kind and replaces its settings in one undo step. The component keeps its name, its place in the tree, its transform, its layout in its parent and the actors and components it points at, such as a Cable's target. With several actors selected, Paste changes the card's component on each of them. A renamed component shows its type after the name, such as **Score (2D Text)**.

Some components work only in world scenes and others only in [Scene Layers](scene-layers.md); the menu shows only those that fit. See [Components](../components/index.md) for every component.

## Actors in scripts

- [Spawn Actor](../scripting/class/spawn-actor.md) creates actors during Play, and [Destroy Actor](../scripting/class/destroy-actor.md) removes them.
- [Get Actor of Class](../scripting/class/get-actor-of-class.md) and [Get All Actors of Class](../scripting/class/get-all-actors-of-class.md) find placed actors.
- [Set Actor Location](../scripting/class/set-actor-location.md) and [Attach Actor](../scripting/class/attach-actor.md) move and parent them; [Get Component World Location](../scripting/class/get-component-world-location.md) and its siblings read and move single components.
- [Set Actor Hidden in Game](../scripting/class/set-actor-hidden-in-game.md) hides an actor and [Set Visibility](../scripting/class/set-visibility.md) one of its components.
- [Get All Actors With Tag](../scripting/class/get-all-actors-with-tag.md) finds actors by their [Tags](../scripting/tags.md#actor-tags).

To give an actor its own events and variables, make it from a Class. See [Classes](../scripting/classes.md) and [Prefabs](prefabs.md).

### Default actors

Every built-in actor with a component that **Place Actors** makes, and every actor you drop from the **Assets** window, is a default actor: an engine class named after the component it holds, such as **2D Text Actor**, **Light Actor**, **Mesh Actor** or **Camera Actor**; an **Empty Actor** and a Prefab's instance stay a plain **Actor**. A reference to one, such as the actor's **Get** node in a Scene or Scene Layer script, has that class, so its component's functions, variables and events are on the actor itself:

- Drag from the reference and pick **Set Text**, **Get Text** or any other member of its component under **Class Functions** and **Class Variables**. There is no need for **Get Component** first.
- Its component's events, such as a 2D Button's **On Click** or a 2D Slider's **On Value Changed**, are Event Dispatchers on the actor: **Bind Event to On Click** or **Assign On Click** runs your event whenever the component raises it.
- Nodes made for one component, such as **Set Light Intensity** or **Set Field of View**, also take the default actor that holds that component. So do the Tween nodes of 2D component properties, such as **Tween 2D Opacity**, **Tween Text Color** or **Tween Scroll Offset**, for each default actor whose component has the property.

The member acts on the actor's first component of that kind. If you removed that component in the **Inspector**, the member does nothing, reads its type's default value and logs an error naming the missing component, as a member called on an empty reference does.

**Spawn Actor** with a default actor class, such as **Light Actor**, creates the actor with its component. A Class can extend a default actor class; a new one starts with its component, and its graphs call the members on **Self**.

A world actor placed on a Scene Layer (a shape, a sprite or a 3D Text) stays a plain **Scene Layer Actor**: a layer holds only Scene Layer Actor classes. Reach its component with **Get Component** there.
