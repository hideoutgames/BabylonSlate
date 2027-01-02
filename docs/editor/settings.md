# Settings

Haptic has two kinds of settings: **Engine Settings** belong to the app on this device, and **Project Settings** belong to the project and travel with it.

## Engine Settings or Project Settings

| | Engine Settings | Project Settings |
| --- | --- | --- |
| Applies to | Every project on this device | This project only, on every device |
| Saved | Immediately | With the project, when you choose **Save All** or auto-save runs |
| Examples | Shortcuts, Undo limits, Auto-Save, viewport camera speed, Scalability | Startup scene, Render Mode, post-processing, collision layers, export options |

## Open settings

- In the editor, choose **Settings > Project Settings** (<kbd>Mod</kbd>+<kbd>Shift</kbd>+<kbd>,</kbd>) or **Settings > Engine Settings** (<kbd>Mod</kbd>+<kbd>,</kbd>).
- In the Project Browser, open the account menu at the bottom of the sidebar and choose **Engine Settings**.

The pages are listed on the left, or, on a phone, in the list at the top of the window.

Each window reopens on the page you left, scrolled to where you were, until you close or reload Haptic. Project Settings remembers this separately for each project.

Use **Search settings** in either window to find a setting by name. Each result shows its page and sub-category, such as **Scalability › Shadows**. Choosing a result opens that page and sub-category at the setting. Part of a setting or page name is enough; a page also appears for a whole related word, such as **Debugger** for `snapshot`.

## When a setting cannot be saved

Settings that belong to this device are saved the moment you change them: Engine Settings, your theme, **Recently Used** lists, the **Debug** menu's choices and the release news you have read. When the device refuses, for example because its storage is full or private browsing blocks it, a notice says why. In a browser and in the desktop app the changes then last until you close Haptic, and are saved after all with the next change that works.

## Sub-categories

Every page groups its settings into sub-categories, such as **Environment Lighting** and **Post-Processing** on **Rendering**.

- Sub-categories start open. Select a sub-category's header to collapse or expand it.
- Haptic remembers the sub-categories you collapse, separately for each page, on this device.
- **Collapse All** and **Expand All**, beside the title of a page with more than one sub-category, fold or unfold them all.
- A setting that depends on the one above it is indented under it and is unavailable while that setting is off.

## Reset a setting

A setting you have changed from its default shows a **Reset** button beside its value. Choose it to put that one setting back.

- In **Project Settings**, the default is the value a new project of the same kind starts with.
- In **Engine Settings**, this device stores only the settings you change. The others follow the defaults of the Haptic version you run, and **Reset** makes a setting follow them again.
- A [Scalability](#scalability) group set to a level follows that level as later Haptic versions tune it. A **Custom** group keeps the values you changed, and its other values follow its level.
- In **Scalability**, a setting inside a quality group goes back to its group's level, and a group goes back to **Medium**, the level every device starts at.
- Lists you fill in yourself, such as collision layers, and values without a default, such as **Startup Scene** or the project's version, have no **Reset**.

## Engine Settings pages

| Group | Pages |
| --- | --- |
| Editor | Undo and Saving, Debugger, Viewport, Scalability, Graph, Assets, Thumbnails, Focus, Keybinds, Interface, Accessibility, About |
| Projects | Templates, Engine Plugins, Engine Extensions, Source Control, Packaging |

- **Undo and Saving**: history limits, and **Auto-Save** (on by default) with its **Auto-Save Interval** (1 to 60 minutes, default 2) for every project on this device. See [Undo and Saving](undo-and-saving.md#auto-save).
- **Debugger**: **Keep Simulation Changes** (see [Choose how to play](../debugging/index.md#choose-how-to-play)), Play debugging defaults (**Pause on Errors**, **Pause on Play**, which starts Play and Simulate paused, and **Play Toolbar**, which you can turn off to [hide the toolbar](../debugging/index.md#hide-the-toolbar) over the game), the [Profiler](../debugging/profiler.md#profiler-settings) and Trace budgets, **Debug Mode**, and **Trace Graphics Errors**, which checks every graphics call so **Copy Error** names the one that failed (rendering is much slower while it is on; it needs Debug Mode). See [Debugging](../debugging/index.md).
- **Viewport**: **Viewport Frame Cap (FPS)** (default 60), **Half Rate When Idle** (default on: after a second without input, camera motion, edits or loading, editor viewports draw at half the Viewport Frame Cap, so animated materials, water and particles keep moving while the editor stays responsive; the first click, key, scroll or edit returns them to the full rate at once; the **Preview** of an asset slows down the same way: a moving Material, Particle System or Water from 30 to 15 frames per second, and a playing Animation, Animation Graph or Blend Space from the display's rate to 30; Play and Preview Build are unchanged; an idle viewport in which nothing moves gives the graphics chip no work until something in it changes), **Uncapped Selection Warm-Up** (default on: an editor viewport you leave alone prepares your first selection, so it shows its outline at once; this holds about 8 bytes of graphics memory for each pixel the viewport draws, such as 2.5 MB on an iPad Pro 11, and up to about 40 MB in Focus on a 13-inch iPad Pro in a Pixel Art project) with its **Selection Warm-Up Limit (MB)** (default 10, available while **Uncapped Selection Warm-Up** is off: a viewport that would hold more prepares nothing, so it uses less memory but the first selection, and the next one after you select nothing, takes longer), **Camera Preview Frame Rate (FPS)** for the preview of a selected Camera or Render Target Capture (default 30), **Camera Speed**, **Joystick** (default on: the on-screen stick that flies the editor camera in every viewport; **Joystick** in each viewport's **Viewport Settings** menu is the same setting), **Disable Joystick in 2D Views** (default on, available while **Joystick** is on: viewports hide the stick while they show 2D, including every Scene Layer, and show it again in 3D), **Drop Distance**, **Place on Surfaces** with its **Placement Trace Distance** (new actors land on the surface in front of the camera, or on the grid where there is none, within that many units, default 2500, 25 m), **Stack New 2D Actors** (**Disabled**, **Scenes Only**, **Scene Layers Only** or **Both**: new actors there go one Z-Order above the highest actor that draws; see [Draw order](../2d/index.md#draw-order)), **Drop Editor World During Simulation and Play** (default off: Play and Simulate keep the editor's Scene viewports in memory, paused, so the game starts and stops at once; turn it on to free them while the game runs and rebuild them when it stops, which uses less memory but makes Stop wait for the scene to load again; Preview Build always frees them), **Occlusion Culling**, which skips objects hidden behind solid shapes in Scene viewports (default on; Play and packaged games follow the project's **Occlusion Culling** in **Project Settings > Rendering**), and **Rendering Overrides**: **Resolution Scale**, **Post-Processing** and **Texture Budget (MiB)** for the editor's views and Play on this device. Each is greyed and shows what [Scalability](#scalability) sets (Post-Processing is on) until you change it; **Reset** follows Scalability again. Packages and Preview Build never use them.
- **Scalability**: this device's rendering quality. **Quality** holds the presets (**Overall Quality** and one per group: Shadows, Resolution, Textures, Materials, Geometry, Water, Post-Processing and Lighting) and every group's settings; **Shadows** holds the shadow settings this device decides. See [Scalability](#scalability).
- **Graph**: default zoom, **Read-Only Pin Defaults**, **Cut Links Tool** (whether **Cut Links** stays chosen or returns to the previous tool after one cut) and **Add Node History** for node graphs. See [Scripting](../scripting/index.md#add-a-node).
- **Assets**: **Import** (**Model Import Default Scale**, **Generate MSDF Atlas for Fonts**, **HDR Import Face Size**), **Editor Textures** (**Editor Texture LOD** with its **Editor Texture Quality**, a percentage of each texture's size in the editor and Play preview, never in exports), and the **Audio** memory budget and voice limit.
- **Thumbnails**: **Generate Thumbnails** turns Content Browser thumbnails on or off.
- **Focus**: which windows stay visible in Focus. See [Windows and Layout](index.md).
- **Keybinds**: change shortcuts. See [Keyboard Shortcuts](../start/shortcuts.md).
- **Interface**: **Compact Mode**. See [Compact Mode](#compact-mode).
- **Accessibility**: text size, motion, touch and timing, number dragging, and graph pin and connection options. See [Accessibility](#accessibility).
- **About**: version and build. The desktop app also has **Automatic Updates** here.
- **Templates**, **Engine Plugins** and **Engine Extensions**: what new projects start with. See [Plugins](../projects/plugins.md) and [Extensions](../projects/extensions.md).
- **Source Control**: your GitHub and GitLab accounts and tokens for other Git hosts on this device. Desktop and mobile apps only. See [Source Control](../projects/source-control.md#link-your-accounts).
- **Packaging**: how the desktop app on a Mac signs and notarizes macOS games and which Apple team signs iOS games, and the build tools and keystore the desktop apps use for Android games. See [macOS games](../publishing/index.md#macos-games), [iOS games](../publishing/index.md#ios-games) and [Android games](../publishing/index.md#android-games).

## Theme

Choose the editor's colors in **Manage Account > Application** in the Project Browser, under **Theme**. Themes belong to this device, like Engine Settings.

- The preview at the top shows how the editor looks with the selected theme. It is a picture only; you can't click it.
- Pick a theme from the list below the preview. **Haptic Dark** is the default. The other built-in themes are **Haptic White** and ports of popular color schemes: **Dracula**, **Nord**, **One Dark**, **Monokai**, **Solarized Light** and **Catppuccin Mocha**.
- Open **Style** to see the color of every part of the editor, grouped into surfaces, text, accents, status, graph, pin, asset type, code and platform colors. The **Code** colors are the code editor's syntax colors.
- Built-in themes can't be changed. Changing a color while a built-in theme is selected creates a custom theme from it, such as **Haptic Dark Copy**, and selects it. Later changes edit that custom theme.
- Custom themes have **Rename** and **Delete**. Deleting the selected theme switches the editor back to **Haptic Dark**.
- **Export Theme** saves the selected theme as a `.haptic-theme.json` file: through the share sheet on iPad and iPhone, a save dialog in the desktop and Android apps, or a download in other browsers. See [Saving exported files](../projects/index.md#saving-exported-files). **Import Theme** adds a theme file as a new custom theme and selects it. Colors the file leaves out use **Haptic Dark**'s colors.

## Compact Mode

**Compact Mode** sets how large the editor's controls are on this device.

- **On**: small buttons, menus and list rows for a mouse, trackpad or keyboard.
- **Off**: the touch layout. On a tablet, menus and the small buttons and fields in dialogs are a little taller, toolbars, tabs, rows and fields elsewhere stay as compact as with a mouse, and a control with room around it takes taps in a larger area. To make them all larger, raise **Touch Target Size** under [Accessibility](#accessibility). On a phone they are larger from the start.

It is on by default everywhere except on iPhone, iPad and Android. Change it under **Engine Settings > Interface**, or in **Manage Account > Application** in the Project Browser. The editor updates as soon as you switch it.

Compact Mode changes only sizes. Touch gestures, such as holding to open a menu or to drag, work in both modes. With Compact Mode off, a pinch zooms viewports, graphs and previews but never the whole page; to enlarge the editor itself, use **Text Size** under [Accessibility](#accessibility).

## Accessibility

**Engine Settings > Accessibility** makes the editor easier to read and operate. Like other Engine Settings, these apply on this device only.

**Display**

- **Text Size** (default 100%): scales text, and the spacing around it, from 50% to 150%. Dragging the slider shows the new size and applies it when you let go. A few small fixed-size labels keep their size, and the viewport is unchanged.
- **Reduce Motion** (default **System**): **On** turns off non-essential animation, such as menus, dialogs and tab transitions sliding or fading, and graph run highlights fading. **Off** keeps animation even when the device asks for less. **System** follows the device's reduced motion setting.

**Touch and Input**

- **Touch Target Size** (default 1×): makes the buttons, tabs, rows, fields, checkboxes and pins you tap in the touch layout (see [Compact Mode](#compact-mode)) up to twice as tall, from 1× to 2×. Text and icons keep their size; for larger text, use **Text Size**. Graph pins use it with a mouse too.
- **Hold Time** (default 500 ms): how long to hold before a menu opens, from 300 to 1500 ms. The viewport's menu waits twice as long. Holding to drag, such as reordering a tree row or drawing a selection rectangle in a graph, starts at half of it. Tab headers keep the device's own hold to drag.
- **Double-Tap Time** (default 350 ms): the longest gap between two taps that still counts as a double-tap, from 200 to 1000 ms. Double-clicking with a mouse follows the device's own setting, except in a viewport, where a double-click that opens a generated item's Class uses this time for mouse and touch alike.
- **Number Snap Strength** (default **Normal**): how long dragging a number field pauses on round values, such as 0.1, 0.25, 1, 10 and 100. **Off**, **Light**, **Normal** or **Strong**.
- **Viewport Zoom Buttons** (default off): adds **Zoom In** and **Zoom Out** buttons to the bottom-right corner of viewports and asset previews, so you can zoom without a pinch or a mouse wheel: the Scene, Scene Layer, Prefab and Timeline Clip viewports, and the Material, Model, Animation, Animation Graph, Blend Space, Skeleton, Water, Texture, Sprite and Skybox Creator previews. Tap a button to zoom one step, or hold it to keep zooming. With **Reduce Motion** on, each tap jumps straight to the next step.
- **Auto-Correct** (default on): turn it off to stop the on-screen keyboard correcting words, capitalising the first letter and suggesting spellings while you type in the editor's text fields, such as names, search fields and text assets. On leaves each field as the device normally behaves. Off also hides spell-check underlines with a hardware keyboard. It applies to the editor only, not to text fields in your game. Name fields that you rename in place and the code editor already have these turned off.

  How well this works depends on the keyboard: on iPhone and iPad it turns off auto-correction, auto-capitalisation and spelling suggestions. On Android, keyboards treat it as a request, and some, such as Gboard, may still show suggestions. Whether the predictive text bar above the keyboard shows is up to the device's keyboard settings.

**Graph Pins**

These apply to every graph editor: Class, Material, Animation Graph, Behaviour Tree and Particle Graph.

- **Tap to Connect Pins** (default off): tap a pin, then a pin on the other side, to connect them. Either side can go first. Tap the first pin again to cancel, or tap another pin on the same side to choose it instead. Tapping anything else, dragging a node, opening a menu or pressing Esc also cancels it; panning and zooming keep it, so you can reach a pin further away. Dragging from one pin to another works either way.
- **Large Pins** (default 1×): a slider from 1× to 2×, in steps of 0.1×, that enlarges every pin, the area you can tap or click around it, and the wires between pins. Nodes grow to fit.
- **Pin Type Letters** (default off): shows a short type name inside every data pin, so types do not rely on color: **B** Bool, **I** Int, **F** Float, **S** String, **V2**, **V3** and **V4** vectors, **R** Rotator, **Q** Quaternion, **T** Transform, **C** Color, **O** Object, **Cl** Class, **A** Asset, **Tx** Texture, **St** Structure, **E** Enum, **Tg** Tag, **D** Delegate, **P** Particle and **?** Wildcard. Array and Map pins show their item type.

**Graph Nodes**

- **Snapped Nodes** (default off): a node moves freely while you drag it and snaps to a grid when you let go, so nodes line up. **Snap Grid Size (Pixels)** (default 32, up to 200) sets the grid, measured at 100% zoom.

**Graph Connections**

- **Node Connection Assistant** (default on): when you move a node near another, previews wires to their matching pins and connects them when you let go. A pin that already has wires connects as if you wired it by hand: one that takes several wires gains another, and any other has its wire replaced, which is drawn dimmed while the preview shows. A wire already joining two pins in range is replaced only by a nearer pin. Drop a node with execution pins on both sides onto an execution wire, with both of its pins near the wire, to wire it in between: the preview shows the two new wires and dims the old one. **Connection Distance (Pixels)** (default 48) sets how near, on screen at the default graph zoom: it grows as you zoom in and shrinks as you zoom out, keeping its size compared to the nodes, down to half when you zoom far out.
- **Shake Nodes to Disconnect** (default on): shaking a node back and forth in place while dragging it breaks all its wires; moving it a long way never does. You can keep dragging and the assistant still connects the node, though not back to the pins it was just disconnected from until you have moved away from them. Turn it off if a tremor or an unsteady hand disconnects nodes by accident.

## Third-party notices

Haptic is built with open-source software. To read the licences, open **Manage Account > Application** in the Project Browser and choose **Third-Party Notices** at the bottom of the page.

- Each row names a package, its version and its licence. Tap a row to read the licence text.
- Rows marked **In Games** also ship in the games you export. Every exported game includes their notices in `legal/THIRD-PARTY-NOTICES.txt`.
- **Application** at the top returns to the Application page.

## Scalability

Scalability belongs to the device, not to the project: a fast desktop and a phone can each draw the same project at the level they can afford. The project decides methods and values that depend on its content; the device decides quality and cost. Change Scalability in **Engine Settings > Scalability**. Like other Engine Settings, it saves at once. Previews redraw with it straight away; Scene viewports update when you close **Engine Settings**, behind **Updating Rendering**, so you can keep changing settings without waiting.

- Every device starts at **Medium** in every group. What you change is kept on this device.
- Editor viewports, asset previews, **Play** and **Preview Build** use this device's Scalability, except the groups that a project sets for its Preview Builds in [Packaged Scalability](../publishing/index.md#packaged-scalability). A Play session that is running keeps the values it started with; the next Play uses your change.
- When you package a game, it takes the Scalability of the device that packages it, and players start with that quality on every device, phones included: Medium, unless you changed it here. A computer whose **Overall Quality** already shows High packages at High until you set it to Medium here. To package a project at the same quality on every device, set its [Packaged Scalability](../publishing/index.md#packaged-scalability). Players and scripts can still change the quality while the game runs: see [Change quality from scripts](../graphics/index.md#change-quality-from-scripts).
- A Scene can override **Shadows** in the Scene Inspector. Its overrides apply on top of this device's values, and on top of the project's for the shadow settings the project owns. See [Shadows](../graphics/shadows.md).

What the project decides and what the device decides:

| Project Settings > Rendering | Engine Settings > Scalability |
| --- | --- |
| **Anti-Aliasing Method**: MSAA, FXAA or Off | **Anti-Aliasing Quality**: Low, Medium or High (see [Anti-aliasing](../graphics/post-processing.md#anti-aliasing)) |
| **Shadow Filter**, **Contact Hardening Size**, **Automatic Shadow Bias**, **Shadow Depth Bias**, **Shadow Normal Bias** and **Shadow Distance Fade** | Every other shadow setting: distance, map sizes, cascades, **Shadow Filter Quality**, Screen-Space and Reflection Shadows, local shadow budget |
| **Occlusion Culling** | Auto LOD, LOD Distance Scale and Mirror Reflections |
| **Pixel Art**: whether the world draws as pixel art, its **Picture Height** and outlines (see [Pixel art](../graphics/pixel-art.md)) | **Pixel Art Samples**: 2, 3 or 4 samples a side for each game pixel |

## Project Settings pages

| Group | Page | Covers |
| --- | --- | --- |
| Project | General | **Clean Unused Project Storage** ([Unused storage](../projects/storage.md#unused-storage)), Compile on Save, **Infinite Loop Detection** and **Loop Count** ([Runaway loops](../debugging/index.md#runaway-loops)), **Garbage Collection Interval** (0.1 to 60 seconds of real time, default 1; see [Objects and lifetime](../scripting/object-lifetime.md#collection)), **Trust This Project** ([Trusted projects](../scripting/typescript.md#trusted-projects)) and Editor Utility Objects |
| Project | Source Control | Mode (Off, Integrated or Manual), repository, branch (the Default Branch in Integrated mode), Publish Project, whether Haptic syncs this desktop folder (Git App) and Git LFS file locking (Lock on Edit, Release Locks After Push). Desktop and mobile apps only. |
| Project | Export | What a game package includes, the quality it starts with ([Packaged Scalability](../publishing/index.md#packaged-scalability)), its App Identity (with the project version and build number) and App Icon, and Export Project |
| Gameplay | Game | Startup Scene, Game Instance, 2D pixels per unit and sorting layers |
| Gameplay | Color Palettes | The palettes color pickers offer, their colors, and palette export and load. See [Color Palettes](color-palettes.md#edit-palettes-in-project-settings). |
| Gameplay | Save Games | Default save definition, slot and profile; preview saves |
| Gameplay | Physics | **Simulation**: **Physics Rate** (30 to 240 Hz, default 60) and **Max Physics Steps per Frame** (1 to 8, default 4; see [Physics steps and frames](../physics/index.md#physics-steps-and-frames)); collision layers and presets |
| Gameplay | Focus Navigation | Keyboard and gamepad focus for Scene Layers |
| Graphics & Audio | Rendering | Render mode, [Pixel Art](../graphics/pixel-art.md), **Anti-Aliasing Method**, **Occlusion Culling** and [Large World Rendering](../graphics/index.md#large-worlds), the project's shadow settings, environment, post-processing, Scene Layer post-processing, resolution, water and Play preview, with **Play Frame Cap** (**Automatic** by default: the display's refresh rate; or **Display Refresh Rate**, or a cap in **Frames per Second**; see [Frame cap](../graphics/index.md#frame-cap)). Scalability and the device's shadow settings are in [Engine Settings](#scalability). |
| Graphics & Audio | Textures | Retry failed texture compression |
| Graphics & Audio | Fonts | Default font and fallbacks |
| Graphics & Audio | Audio | Audio Mixer, occlusion and reverb |
| Miscellaneous | Extension categories | Settings an enabled extension adds, under the name it chooses. See [Extensions](../projects/extensions.md#project-settings). The group shows only when an enabled extension adds one. |
| Plugins & Extensions | Plugins | Enable, create and import plugins |
| Plugins & Extensions | Project Extensions | Editor tools and game libraries in this project |

Each topic's guide covers its settings: for example [Graphics](../graphics/index.md), [Collision](../physics/collision.md), [Save Games](../scripting/save-games.md), [Publishing](../publishing/index.md) and [Source Control](../projects/source-control.md).

To build a playable copy of your game, choose **Settings > Packaging** in the toolbar (<kbd>Mod</kbd>+<kbd>Shift</kbd>+<kbd>B</kbd>). See [Publishing](../publishing/index.md).

To close the project and return to the Project Browser, choose **Settings > Project Browser** in the toolbar.

To read this documentation in the editor, choose **Settings > Documentation** in the toolbar. See [Documentation in the Editor](documentation.md).
