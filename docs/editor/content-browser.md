# Content Browser

The Content Browser holds every asset in your project. Use it to create, import, organise and open assets.

It is always the first document tab and cannot be closed. Press <kbd>Alt</kbd>+<kbd>B</kbd> to switch to it.

## Layout

- **Folders** on the left shows the folder tree. Drag the divider (**Resize Folders**) to change its width. With **Filter** set, the tree lists only assets of the ticked types; every folder still shows. Double-tap an asset's row anywhere except its name, or select it and press <kbd>Enter</kbd>, to open it as from the grid.
- The asset grid on the right shows the selected folder. Double-tap an asset to open it, or a folder to go into it.
- Each tile shows the asset's name and, below it, its type as **New Asset** names it, such as **Scene Layer** or **Material Instance**; an extension's asset shows the name its extension gives the type. A Class shows what it derives from instead: **Actor** for anything based on Actor, **Subsystem**, **Game Instance**, **Component**, **Function Library**, **Editor Function Library**, **Debug Command**, **Editor Utility Object**, **Behaviour Tree Task**, **Behaviour Tree Decorator**, **Behaviour Tree Service**, **Rich Text Appear Mode**, **Rich Text Letter Effect**, **Rich Text Decorator** or **Easing Curve**; any other Class shows **Object**.
- An asterisk (**\***) after an asset's name, on its tile and in **Folders**, means the asset is unsaved: a new asset you have not saved yet, or one with unsaved changes in an open tab (see [New assets are unsaved until you save](undo-and-saving.md#new-assets-are-unsaved-until-you-save)). Folders are never marked.
- On a phone, choose the folder button above the grid to open **Folders**. Choosing a row closes it again and shows the folder, or the asset selected, in the grid.

The toolbar above the grid has:

| Control | Use |
| --- | --- |
| New Asset | Open a menu with **Folder** first under **Structure**, **Class** and **Code** next under their own **Class** category, then the other asset types grouped by category, with a search field at the top. **Folder** creates a folder at once (see [New folders](#new-folders)). Pick a type, then name the asset to create it in the current folder. Click **Location** to pick a different folder before you create it. The new asset opens in a tab at once, and is selected here; if **Filter** or the search would hide it, they are cleared so you can see it. The new asset is unsaved until you choose **Save All** or auto-save runs. See [Assets](../assets/index.md) for every type; enabled [extensions](../projects/extensions.md#asset-types) can add their own. |
| Import | Import files into the current folder. A ZIP imports into a new folder named after it. See [Importing Assets](importing.md). |
| Search assets… | Filter the grid by name, path or the type its tile shows, such as `scene layer` or `actor`; several words match in any order. In the top **Content** folder, the search also finds assets and folders in every sub-folder of the project; in any other folder it searches only that folder. Plugin and extension folders are not searched from **Content**. |
| Filter | Show only the asset types you tick under **Asset Types**, in the grid and the folder tree. It lists each type in the project by name, in alphabetical order. Folders always show. |
| Sort | **Name A–Z**, **Name Z–A**, **Type A–Z**, **Type Z–A**, **Date Modified (Newest)** or **Date Modified (Oldest)**, in the grid and the folder tree. Numbers in names count (`Run_2` before `Run_10`), and types go by what the tiles show. |
| Select | Turn on Select mode to pick several assets and folders by tapping them (see [Select assets](#select-assets)). While it is on, the button reads **Cancel**. On a phone it is the circled check icon next to **Import**. |

## Select assets

- Tap a tile to select it. With a mouse, <kbd>Ctrl</kbd>-click (<kbd>Command</kbd>-click on a Mac) adds or removes a tile, and <kbd>Shift</kbd>-click selects every tile up to it.
- Tap empty space to clear the selection.
- With a selection, the toolbar shows **Open** (for one asset or folder), **Deselect** and **Delete (N)**.

To select several items by touch, choose **Select** in the toolbar, or **Select** in a tile's menu to start with that tile selected. In Select mode:

- Each tile shows a circle, filled with a check when the tile is selected.
- Tapping a tile adds it to the selection or removes it. Double-tapping opens nothing, and tapping empty space keeps the selection.
- **Select All** selects every asset and folder the grid lists, including those you would have to scroll to. Once they are all selected it reads **Deselect All**, which removes them.
- **Open** and **Delete (N)** act on the selection. Opening an item, or deleting the selection, ends Select mode.
- Going into another folder clears the selection but keeps Select mode on.
- Choose **Cancel**, or press <kbd>Esc</kbd>, to clear the selection and leave Select mode.

On a phone, **Open**, **Select All** and **Delete (N)** sit below the grid.

## Asset menu

Hold or right-click an asset or folder, in the grid or the folder tree, to open its menu. Items depend on the selection:

| Item | Description |
| --- | --- |
| Open | Open the asset in its editor. |
| Select | Turn on Select mode with the menu's items selected (see [Select assets](#select-assets)). Not shown while Select mode is on. |
| Open in External Editor | Desktop app, one [Code](../assets/code.md) asset. Open its `.ts` source in your computer's default editor for it. |
| Generate Thumbnail | Redraw the thumbnail of a Texture, Model, Animation, Material, actor Class, Sprite, Tileset or Tilemap. |
| Generate MSDF Atlas… | Fonts with a source font file, except pixel fonts. Make or replace the Font's MSDF atlas, with the options in [Font](../assets/font.md#msdf-atlas). Off for a Font in a read-only folder, such as **Engine Content**. |
| Import MSDF Atlas… | Fonts only; off for a Font in a read-only folder. Attach a pre-made MSDF atlas: pick one JSON and the PNG it names. A JSON that names no atlas page pairs only with a PNG of the same name that contains `msdf`, such as `Ui-msdf.png` for `Ui-msdf.json`. A second JSON, any other PNG or a file of another type in the pick is refused. |
| Create … | Make a new asset from the selection. See [Create from assets](#create-from-assets). |
| Duplicate | Copy the selection in place. |
| Rename | Rename one asset or folder on its tile (see [Rename](#rename)). References to it stay connected. |
| Retarget… | Animations only. Retarget the selected Animations to another Skeleton. |
| Assign Skeleton… | One Model with a Skeleton. Move the Model and its Animations onto another Skeleton with the same bones (see [Skeleton](../assets/skeleton.md#move-a-model-onto-another-skeleton)). |
| Move… / Copy to Folder… | Move or copy the selection to a folder you pick. |
| Copy Asset Reference | Copy a reference to the asset: its path and its ID, such as `assets/Textures/Rock.hasset#3f2a…`. Paste it into [Code](../scripting/code.md#using-assets-in-code) or a 2D Rich Text `[img=…]`. The ID finds the asset after you rename or move it. If the clipboard refuses the copy, the Content Browser says so. |
| Show References | Open the references graph (below). |
| Open Documentation | Open the page of the asset's type in this documentation. |
| Source Control | While [Source Control](../projects/source-control.md) is on: who holds the asset's lock, and lock actions such as **Lock** and **Release Lock** (see [Source Control in the Content Browser](#source-control-in-the-content-browser)). |
| Delete | Delete the selection. |

Double-tap empty space in the grid to open the **New Asset** menu there. Hold or right-click empty space in the grid for **New Folder**, **New Asset** and **Import**, or empty space in the folder tree for **New Folder**. The menu of a top folder of the tree, such as **Content**, opens that folder and offers what the grid's empty space does.

### Create from assets

The **Create** items build a new asset from the selected assets. Each one appears only when every selected asset is of a type it takes, and no folder is selected. The new asset goes in the same folder as its source (the first selected asset, in name order) and opens. When one choice makes several assets, none of them opens. Like **New Asset**, they are unsaved until you choose **Save All** or auto-save runs.

New assets are named after their source. If an asset of the same type in the folder already shows that name, ` 2`, ` 3`, … is added.

| Item | Takes | Makes |
| --- | --- | --- |
| Create Instance | One Material or Material Instance | A [Material Instance](../assets/material-instance.md) of it, named `<Name>_Instance`. |
| Convert to 2D > Create Sprite / Create Sprites | Textures | One [Sprite](../assets/sprite.md) per Texture, showing the whole image with the default pivot and collision. |
| Convert to 2D > Create Animation | Textures | One [Sprite Animation](../assets/sprite-animation.md) with a frame per Texture, in name order (`Run_2` before `Run_10`), named after the first without its trailing number (`Run_1` makes `Run`). |
| Convert to 2D > Create Sheet Animation / Create Sheet Animations | Textures | One Sheet [Sprite Animation](../assets/sprite-animation.md) per Texture, with a frame per cell. A Texture whose width is a whole multiple of its height is cut into square cells side by side (stacked when its height is a multiple of its width); any other Texture is one frame. |
| Create Sprite Animation | Sprites, or Textures and Sprites mixed | One Sprite Animation with a frame per asset, in name order, named as Create Animation names it. |
| Create Tileset | One Texture | A [Tileset](../assets/tileset.md) of it, sized from the Texture. |
| Create Material | Textures | A [Material](../assets/material.md) per group of Textures that share a name before a map suffix (below). |
| Create Tilemap | Tilesets | One [Tilemap](../assets/tilemap.md) with every selected Tileset in its Palette, using the first Tileset's tile size. |
| Create Prefab | Models | One [Prefab](../assets/prefab.md) with a Mesh component for each Model. |
| Create Actor | Models, Sprites and Particle Systems, mixed | One Actor [Class](../assets/class.md) with a component for each asset: a Mesh for a Model, a Sprite for a Sprite, and a Particle component that plays on start for a Particle System. |
| Create Particle System | Up to eight Basic Particle Emitters and Particle Graphs | A [Particle System](../assets/particle-system.md) that plays them together. |
| Create Child Class | One Class or Code asset | A Class whose parent is that class, named `<Name>_Child`. Not offered for a class that cannot have children. |
| Create Child Code | One Code asset | A [Code](../assets/code.md) asset whose parent is that Code asset, named `<Name>Child`. |
| Create Data Definition | One Structure | A [Data Definition](../assets/data-definition.md) whose fields start as the Structure's. |
| Create Data Tree | One Data Definition | A [Data Tree](../assets/data-tree.md) that uses the Data Definition. |
| Create Linked Save Game | One Data Definition | A [Save Game](../assets/save-game.md#fields-from-a-data-definition) that takes its fields from the Data Definition. |
| Create Render Target Texture | One Render Target | A [Render Target Texture](../assets/render-target-texture.md) that shows the Render Target. |
| Create Animation Graph | One Skeleton or Model | A 3D [Animation Graph](../assets/animation-graph.md) on the Skeleton (a Model's own Skeleton), named after it without `_Skeleton`. |
| Create Blend Space | One Skeleton or Model | A [Blend Space](../assets/blend-space.md) on the Skeleton (a Model's own Skeleton), named `<Name> Locomotion`. |

**Create Material** reads each Texture's name:

| Name ends in | Wired to |
| --- | --- |
| `_normal`, `_norm`, `_nrm`, `_nor`, or has the word normal, normals or normalmap anywhere | **Normal**, through a Normal Map node |
| `_roughness`, `_rough`, `_rgh` | **Roughness** (red channel) |
| `_metallic`, `_metalness`, `_mtl` | **Metallic** (red channel) |
| `_ao`, `_occlusion`, `_ambientocclusion` | **Ambient Occlusion** (red channel) |
| `_orm`, `_arm` with a size after it, or occlusion, roughness and metallic written out in that order: one image for all three | **Ambient Occlusion** (red channel), **Roughness** (green channel) and **Metallic** (blue channel) |
| `_roughnessMetallic`, `_metallicRoughness`: one image for both | **Roughness** (green channel) and **Metallic** (blue channel) |
| `_emissive`, `_emission`, `_emit` | **Emissive** |
| `_basecolor`, `_albedo`, `_diffuse`, `_diff`, `_color`, `_col`, or none of these | **Base Color** |

A `-`, `.` or space works in place of `_`, or a capital starts the word, and case does not matter otherwise, so `Rock_albedo`, `RockNormal` and `rock-rough` make one Material named `Rock`. A number or a size may follow the word and stays in the name: `Wall_01` and `Wall_Normal_01` make one named `Wall_01`, and `brick_diff_2k`, `brick_nor_gl_2k` and `brick_rough_2k` one named `brick_2k`. [Import](importing.md#textures) picks the **Usage** of normal, roughness, metalness and occlusion maps by the same words. A group without a Base Color Texture keeps the default color. If two Textures in a group end the same way, the first in name order is used. A normal map that ends in `dx` looks right because Import turns on [**Flip Green Channel**](../assets/texture.md#settings) in it. With that off, a `gl` map in the group [is used instead](importing.md#textures), and without one the bumps look upside down and a window says so. An image with several maps in one, such as `brick_orm`, `brick_arm_2k`, `T_Brick_OcclusionRoughnessMetallic` or `brick_metallicRoughness`, gives each of its inputs one channel. A separate occlusion, roughness or metallic map in the group wins for its own input: with `brick_orm` and `brick_rough`, **Roughness** comes from `brick_rough`, and **Ambient Occlusion** and **Metallic** still from `brick_orm`. An image that names the three in another order, such as `brick_MetallicRoughnessOcclusion`, joins its group but is not wired: tools do not agree on what its channels hold, so look at them and wire it yourself. All samples but those of Base Color and Emissive read their Texture as **Data (Linear)**.

## New folders

**New Folder** creates a folder named `NewFolder` (`NewFolder_2`, `_3`, … when that name is taken) in the current folder, selects it and opens its name for editing, with no dialog. On a touch screen the on-screen keyboard opens with it. Type a name and press <kbd>Enter</kbd>, or tap elsewhere. <kbd>Esc</kbd> keeps `NewFolder`. A name that is invalid or already used opens **Rename Folder** with the reason.

Create a folder with **Folder** in the **New Asset** menu, **New Folder** in the empty-space menu of the grid or the folder tree, or <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>N</kbd>. From the tree's empty space, the name opens in the tree; otherwise it opens on the folder's tile in the grid.

## Asset names

An asset has two names: the name you type, which the editor shows everywhere (its tile, its document tab, pickers, search, the Outliner and messages), and a file name that Haptic makes from it so the project opens the same on every computer and device. **New Asset**, **Rename**, **Duplicate**, **Copy to Folder…**, importing and **Create** items all make the file name the same way:

| You type | File name |
| --- | --- |
| `Player Sprite` | `Player_Sprite` |
| `Café`, `Straße` | `Cafe`, `Strasse` |
| `Москва` | `Moskva` |
| `日本 Level`, `名前` | `日本_Level`, `名前` |
| `Hero 🤖` | `Hero` |
| `🤖` | `Asset` |
| `CON` | `CON_` |

- Accented letters, and Greek and Cyrillic letters, become plain letters. Letters of other writing systems, such as Japanese, Chinese, Korean, Arabic, Hebrew, Thai or Hindi, stay as you type them.
- Emoji, symbols, punctuation and spaces become `_`, and are dropped at the start and end.
- A name with nothing left, such as emoji only, gets the file name `Asset`.
- File names are at most 64 characters, and short enough in bytes for every disk, however long the name.
- When another file in the folder already has that file name, in any letter case, `_2`, `_3`, … is added: `Cafe` and `Café` in one folder are `Cafe` and `Cafe_2`.
- **Rename** changes both names; the file follows the new name.

**New Asset** and **Rename** refuse the same names, with the same reason:

- an empty name, `.` or `..`
- a name that ends with a period
- a name that contains `/`, `\`, `:`, `*`, `?`, `"`, `<`, `>` or `|`
- a name another asset of the same type in the folder already shows, in any letter case, such as `hero` beside `Hero`
- a name whose file would make a path inside the project longer than 160 characters, so the project would not work on Windows (see [Names that work on Windows](../projects/storage.md#names-that-work-on-windows))

Assets of different types may share a name, such as an Enum and a Structure both named `Rock`; when their files would clash, the later one is numbered. A Class's or Code asset's file name is also its class name in scripts, so it is unique in the whole project and never an engine class name: a Class you name `Actor` is shown as `Actor` but its file and class name are `Actor_2`. Class names in scripts use only plain letters, digits and `_`: a Class whose file name keeps other letters gets a class name from its plain part, or `Class`, and a short code, such as `Level_c477a4` for `日本 Level`. A new Code asset's code declares that class name. **Duplicate** names the copy `<Name> 2`, `<Name> 3`, …, so a copy of `Player Sprite` is `Player Sprite 2` in the file `Player_Sprite_2`, and counts on from a number the name ends in, so a copy of `Level 1` is `Level 2`; **Copy to Folder…** keeps the name when the folder does not show it yet. An imported file keeps its name, so `Héro Texture.png` shows as `Héro Texture` in the file `Hero_Texture`, and importing it again into the same folder gives `Héro Texture 2`.

A file named some other way, such as one added outside the editor, keeps its file name until you rename it.

Folders are named by the same rule, and have no other name: **New Folder**, **Rename**, **Duplicate**, **Copy to Folder…** and imported ZIP folders all use it, so `Old Props` becomes the folder `Old_Props`. When the rule changes what you typed, **Rename Folder** opens and shows the name the folder gets (**The folder is named Old_Props.**) before you confirm. A folder whose name differs from another in the same folder only by letter case is refused. A folder named some other way keeps its name until you rename it.

## Rename

**Rename** in the asset menu, or <kbd>F2</kbd> with one asset or folder selected, opens the name on its tile for editing, the same way as a new folder. Type a name and press <kbd>Enter</kbd>, or tap elsewhere; <kbd>Esc</kbd> keeps the old name. A name that is invalid or already used ([Asset names](#asset-names)) opens **Rename Asset** or **Rename Folder** with the reason. When the current folder does not show the tile (a search hides it), **Rename** opens that dialog instead. A rename you finish while another operation, such as the previous rename, is still finishing runs as soon as that operation ends. In the folder tree, double-tap a name or press <kbd>F2</kbd> to rename it in the tree.

A duplicated Class is a new Class with its own variables, functions, events and Event Dispatchers: its graphs use its own copies of them, and nodes in other Classes keep using the original's. Classes copied together by **Copy to Folder…** use each other's copies. **Get Save** and **Set Save** nodes in a copy keep using the project's default [Save Game](../assets/save-game.md).

If something you copy has unsaved changes in an open tab, **Duplicate** and **Copy to Folder…** list it and ask first: **Save All** saves your changes and then makes the copy, and **Cancel** copies nothing.

While **Duplicate** or **Copy to Folder…** runs, a progress window shows the item being copied and how many files are done. Choose **Cancel** to stop; the copies made so far are removed, so the content is left as it was.

A Sprite's thumbnail shows its whole Texture, a Tileset's its whole sheet, and a Tilemap's all the tiles its visible layers paint, over a checkerboard where nothing is drawn. They are drawn again when you save them or a Texture or Tileset they show, and **Create Tileset** draws the new Tileset's. A Sprite or Tileset without a Texture and a Tilemap with nothing painted keep the type icon, and a Sprite Animation always shows its icon.

The thumbnails of a Material, a Model, an Animation and an actor Class seen from an angle are lit by the same sky as the asset's preview, so a metal reflects it, and show nothing of the sky behind the asset.

A Material's thumbnail and an actor Class's are drawn again when you save them, so a Material or Class you create gets its thumbnail with its first save. Saving also draws again the Materials and Classes that show a saved asset, such as a Material with a saved Texture, a Class that uses it or a child Class: the nearest first, 16 at most for one save. Any other keeps its type icon until you choose **Generate Thumbnail**.

A Material Instance, and a Material whose **Domain** is Particle or Post-Process, has no thumbnail: it keeps its type icon, and its menu has no **Generate Thumbnail**. With several assets selected, **Generate Thumbnails** draws those that have one.

An actor Class's thumbnail shows its components. A Class whose parent, at any depth, is **Scene Layer Actor** is drawn flat and straight on, as the 2D view shows it, and so is any other Class that draws only 2D elements, such as Sprites, Tilemaps and 2D components. Every other Class is drawn from an angle.

A copy made with **Duplicate** or **Copy to Folder…** starts with the thumbnail of what it was copied from, until its own is drawn.

A new project, whether from a starter, a template or an imported project, draws a thumbnail for every asset that has one when it first opens. They appear one by one while you work.

Asset pickers show the same thumbnail: in the closed picker in place of the type icon, and on each row of the **Pick Asset** list. An asset without a thumbnail, or a type that has none, keeps its icon.

A heavy asset can take a long time to draw on a slow device. A thumbnail that takes too long keeps the asset's type icon, and Haptic may try once more, with more time, when nothing else is waiting. Choose **Generate Thumbnail** to draw it again at any time.

## Move assets

- Drag an asset from the grid onto a folder in the folder tree. With a mouse, just drag; with a finger, drag sideways, or hold the asset briefly first. A selected asset takes the whole selection with it. Folders in the grid take no drop. On a phone, where the tree covers the grid, use **Move…**.
- Drag a row of the folder tree onto a folder in the tree. With a finger, hold the row first.
- Or choose **Move…** and pick the destination.

You stay in the folder you have open, whatever you move out of it.

A move is refused where another asset of the same type already shows the name. Where only an asset of another type does, both keep the name and the moved file is numbered if the two would clash.

References to moved and renamed assets stay connected. [Code](../scripting/code.md#classes-as-values) that names a renamed graph Class is rewritten to the new name; a rename that code cannot follow is refused with the reason.

You can also move assets and folders between your project's folders and a plugin's folders, in either direction. They keep their identity, so everything that uses them still does. Engine plugins are read-only: nothing moves into or out of them. **Copy to Folder…** copies only within the same project or plugin.

When a move changes how a plugin behaves, **Move…** shows **Plugin Content Changes** before you confirm. A drag that would cause such a change opens **Move…** instead of moving at once. You see this when:

- A plugin would use project content, or content of a plugin it does not list as a dependency. A copy of the plugin exported or installed in another project would be missing that content.
- An export preset turns the plugin off. Exports from that preset would leave out what you moved.

## Delete assets

Deleting asks for confirmation and cannot be undone.

- If other assets or settings use what you are deleting, the dialog lists them under **Referenced by**. **Delete** clears those references. An entry of an Array variable becomes **None** and the entries after it keep their index.
- A folder that holds a damaged file, or a copy of an asset with the same id, is not deleted, and nothing else in the selection is either. **Delete Failed** names the file to fix or remove first.
- Deleting a Model also removes the foliage painted with it. Other Models painted in the same strokes stay.
- When you delete a Class that is used elsewhere, choose a replacement under **Replace Class**, or leave **None**. **Delete** then asks once more: review the replacements and confirm with **Delete and Update References**. With **None**, settings that held the Class are empty, and a child of the deleted Class takes the deleted Class's own parent, so a child of an Actor Class stays an Actor. If you delete that parent too, the child takes the next one up that is left. [Code](../scripting/code.md) that names a deleted graph Class names the graph Class you chose instead. With **None**, or when either Class is written in Code, it keeps naming the deleted Class until you change it.

## Show References

**Show References** (<kbd>Alt</kbd>+<kbd>R</kbd>) draws a graph of what the asset uses and what uses it.

- Select a node to see its path. Double-tap it, or choose **Open Asset**, to open it.
- **Focus Asset** returns to the asset you started from.

## Plugin content

Plugin folders appear in the tree when **Project Settings > Plugins > Show Plugin Content** is on. Engine plugins are marked **(Read Only)**: you cannot create, import, rename, duplicate, move or delete there, and those menu entries are off, as is **Delete (N)** in the toolbar. The read-only **Engine Content** folder holds the [built-in Fonts](../assets/font.md#built-in-fonts) every project has; pickers list them whether or not the folder is shown. See [Plugins](../projects/plugins.md).

The content folder of an enabled gameplay extension appears when its **Appear in Content Browser** is on, whatever **Show Plugin Content** says. See [Gameplay extensions](../projects/extensions.md#gameplay-extensions).

## Source Control in the Content Browser

While [Source Control](../projects/source-control.md) is on, assets show who has locked them, in the tile's top right corner and at the end of their row in the folder tree:

- A plain lock is your own (**Locked by You**).
- An outlined red badge with a person is someone else's lock. Its tooltip names them (**Locked by** and their name).

In Integrated mode the corner also shows what changed since the last commit: a green **+** for an asset you added, **M** for one you changed. A deleted asset has no tile; the **Changes** window lists it.

The asset menu's **Source Control** submenu starts with who holds the lock, when the asset is locked, then offers what applies:

| Item | Description |
| --- | --- |
| Lock | Lock the asset, so others can't edit it. With several assets selected, locks each one nobody holds. |
| Release Lock | Release your lock. With several assets selected, releases each of yours. |
| Force Unlock… | Someone else's lock, one asset: remove it after a confirmation. They may still have unpushed changes. |
| Show Changes | Integrated mode, one changed asset: compare it with the last commit in the Source Control tab. |
| Show History | Integrated mode, one asset: list the commits that changed it in **History**. |
| Revert… | Integrated mode, one changed asset: put back the last committed version after a confirmation, as **Revert Asset** does. An asset you added since then is removed. |

Lock actions are unavailable until you are signed in to the project's host.
