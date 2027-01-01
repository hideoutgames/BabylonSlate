# Your First Project

Create, open, save and close projects from the Project Browser, the screen Haptic shows when no project is open.

## Create a project

1. In the Project Browser, choose **New Project**.
2. In the **New Project** dialog, pick a starter or an installed template. On a phone its details open next, and the arrow at the top goes back to the templates.
3. Enter a **Name**. If you leave it empty, Haptic uses the suggested name shown in the field.
4. In the iPad, iPhone, Android and desktop apps, choose **Hosting**: **Local** keeps the project on this device; **Remote** also creates a new repository for it on GitHub or GitLab and syncs it there ([Create a Remote project](../projects/source-control.md#create-a-remote-project)). Haptic remembers your last choice on this device.
5. Optionally pick a **Color** and an **Icon** for the project card, or choose **Upload Picture** (PNG, JPEG or WebP). The card above the name shows how it will look in the Project Browser. After uploading, switch between the picture and an icon at any time without uploading again.
6. Optionally open **Options** to change where the project is stored and its resolution.
7. Choose **Create**. The editor opens with the **Content Browser**.

You can also start from a template directly: choose one under **Templates** in the Project Browser sidebar to go straight to step 3. When you have no projects yet, the Project Browser shows **Start Your First Project** with **Basic 3D**, **Basic 2D** and **Blank**, which do the same.

While Haptic creates and opens the project, the loading screen names the step it is on: **Creating Project…** with the percent of the work done so far (for example **Creating Project… 40%**), **Opening Project…**, then **Preparing Editor…**. A Remote project adds **Initializing Source Control…** while Haptic creates its repository and pushes it. Opening a project shows **Opening Project…** and **Preparing Editor…**.

## Starters

| Starter | What you get |
| --- | --- |
| Blank | An empty project with one empty scene. |
| Basic 3D | A 3D scene with a daylight sky, a sun, a floor, a camera and an animated Mannequin character, plus ready-made Input Actions and Axes (Jump, Confirm, Move, Look). |
| Basic 2D | A 2D scene with a camera and a robot character: a starter Class, **Robot**, whose Sprite shows the robot, placed just below the middle of the view. The robot's Texture and Sprite are in **Robot** in the Content Browser (Kenney's toon robot, CC0). |
| Feature Test | A large showcase of every engine feature. Listed only when **Debug Mode** is on (see below). |

Use **Search Templates…** to find one by name, and the sort menu beside it to list them by **Most Used** (the default) or **Name A-Z**. Installed templates appear under **Installed**. To add one, choose **Add Template** in the template list and pick a project ZIP made with **Export Project**. **Engine Settings > Templates** lists the templates you have. A template keeps no Git repository data, and a project made from one starts with Source Control **Off**.

## Options

| Option | Description |
| --- | --- |
| Location | **App Documents** (iPad, iPhone and Android) or **Projects Folder** (desktop) keeps the project in the app's own storage. **Choose Folder** asks for a folder when you choose Create. On iPad, iPhone and Android a Remote project is always created in App Documents. On the web, projects are stored in the browser. |
| Resolution | The game's design size for Play and exported games. Default 1920 × 1080. |
| Black Bars | Adds bars to keep the design size. Off, the game fills the window without stretching. |
| Pixel Art Optimized | Off by default. Sets the project up for pixel art: **Pixel-Perfect Mode** with **Nearest Texture Filtering**, **Upscaling** set to **Pixelated**, full resolution, and no anti-aliasing. It also makes the built-in [Ark Pixel](../assets/font.md#ark-pixel) 12px Proportional font the **Default Font**, so text is pixel perfect; other new projects use the built-in Onest. **Pixel Art Size** picks a design size of 640 × 360 or 320 × 180. The starter scene's camera and Layer Camera frame that design size at one design pixel per texture pixel (at the default 1 Pixels per Unit, 640 × 360 units for 640 × 360, 320 × 180 for 320 × 180), and so do scenes you create later. With **Black Bars** off, the view extends to fill the screen instead of showing bars. You can change every one of these settings later. |
| Native Resolution Scene Layers | Shown with Pixel Art Optimized. Off by default. Draws [Scene Layers](../scenes/scene-layers.md) at the screen's full resolution, so menus and text stay sharp while the world keeps its game pixels ([Sharp Scene Layers over pixel art](../graphics/index.md#sharp-scene-layers-over-pixel-art)). |
| Pixel Art Rendering | Off by default. Shown for the Blank and Basic 3D templates. Turns on [Pixel Art](../graphics/pixel-art.md), which draws the 3D world as few, large, hard pixels. It is separate from Pixel Art Optimized, which does not change how the world is drawn. With both on, the picture is as tall as the design size, so each game pixel is one design pixel (for a design height from 48 to 1,080; a taller one gets a picture 1,080 tall). |

An installed template brings its own resolution, bars and pixel art settings, so **Options** offers only **Location** for it.

Change the resolution later in **Project Settings > Rendering**. See [Where Projects Live](../projects/storage.md) for more on storage.

## Open a project

- Tap a project card to open it.
- Choose **Open** to open a project folder from elsewhere. On the web, **Open** offers **Import Folder** and **Import ZIP**, which copy the project into the browser.
- Use **Search Projects…**, **Sort** and **View** (Large Cards, Small Cards or List) to find projects.

Each card has a **Project Actions** button (also a long-press or right-click on the card) with **Open**, **Edit** (name, color and picture; a name another listed project has is refused), **Select Project** and **Delete**, which permanently deletes the project. For a project in a folder you chose yourself, this item is **Remove From List** instead, and the folder stays as it is.

To work with several projects at once, choose **Select** beside **Sort** and **View**, or **Select Project** on a card. Each card shows a circle; tap a card to select or deselect it. **Select All** selects every project the search shows, **Delete** deletes the selected projects ([Delete several projects](../projects/storage.md#delete-several-projects)), and **Cancel** ends selection.

## Play it

1. In the **Content Browser**, double-tap the **main** scene to open it.
2. Choose **Play** in the toolbar.
3. Choose **Stop** to return to the editor.

## Save and close

- Choose **Save All** (<kbd>Mod</kbd>+<kbd>S</kbd>) to save every changed document, new assets and the project settings. A new asset is unsaved until then. Haptic also auto-saves everything, new assets included, every 2 minutes. See [Undo and Saving](../editor/undo-and-saving.md).
- To close the project, choose **Settings > Project Browser** in the toolbar. Haptic returns to the Project Browser.

If anything is unsaved, **Unsaved Documents** lists it. Choose **Save All**, **Discard** or **Cancel**.

In the desktop app, closing the window or quitting with unsaved changes asks first. **Discard Changes** closes without saving them; **Cancel** goes back to your project so you can save.

## Feature Test

Feature Test is a developer starter that places every engine feature in a few scenes. It is useful for checking how a device performs.

1. Turn on **Engine Settings > Debugger > Debug Mode**.
2. Create a project from the **Feature Test** starter.
3. Choose **Debug > Run Feature Test Check…** (on phones, **More Tools** first).
4. Pick **Quick (Current Scene)**, **Full (All Scenes)**, **Benchmark**, **Breakdown**, **Profile** or **Soak**, then choose **Start**.
5. When it finishes, choose **Copy Report** to copy the plain-text results.

A scene fails when it does not load, a console command fails, Play reports an error, the game view stays black, or the graphics context is lost. The report also shows how many frames each scene drew, held and skipped while it was measured, and why it held them (for example, the scene was not ready to draw).

If the graphics context is lost while Play loads a scene, the check starts Play once more when the context is back and measures that load; the scene still fails. While Play starts, the status shows where its load stands, for example **paused before the first tick**, and a check you cancel then reports it.

If the app crashes or reloads during a check, choose **Run Feature Test Check…** again: it shows the report up to where the app stopped, with what the editor held at the end, so you can still copy it. This works even when Haptic was updated in the meantime: the report then starts with a line saying another version of the editor wrote it, and if this version cannot read it, you get the report exactly as it was saved. The report also lists the last steps the app reached before it stopped; during a Benchmark, Breakdown or Profile these include each command the check ran, with how much memory the app had left and how much its textures used at that moment. The report then lists what Haptic recorded before it stopped, such as an error, a part of the editor that failed to download, a reload of its own, an error message it showed, or a lost graphics context, and its **Did not finish** line names the most likely cause. When nothing was recorded, the device or browser stopped the page from outside, for example because it ran out of memory.

Benchmark plays every scene at each quality level and takes about ten minutes; keep the device awake and plugged in.

Soak plays one scene for as many minutes as you choose, at your own quality settings, and writes a row every 30 seconds: the frame rate, what a frame costs, how fast a fixed test load runs, and how hot the device says it is. It shows what heat costs over time. Keep Haptic in front.

Breakdown shows what each feature costs your device's GPU. It plays two scenes, measures each feature on its own between unchanged baselines, and also measures occlusion culling seen from two cameras. It needs no console commands. Choose how it measures:

- **Add One** (the default) starts from a light setup well below what the GPU can handle: the Low quality level at half resolution, without post-processing, anti-aliasing, water reflections, water refraction, occlusion culling or captures. It turns one feature on at a time at its Medium value, so each change is that feature's own cost. The report flags **OVER CAP** when even the light setup took over 30 ms of GPU time per frame, because the costs are then unreliable.
- **Remove One** starts from the Medium quality level and turns one feature off at a time, showing what each saves there. A GPU that is already at its limit shows only whether removing a feature brought it back under, not what the feature costs.
- **Water** plays only FT_World at the Medium quality level at half resolution, so the GPU does not saturate. It turns all water off, then one part of water at a time (its depth pre-pass, lighting, shadows, waves and foam, as the `waterdebug` console command does), and lowers each water quality setting, showing what each part of water costs there.
- **Shadows** plays the main scene, FT_Occlusion and FT_Stress at the Medium quality level at half resolution. It turns shadows off as a whole, then one part at a time: the objects drawn into the shadow maps, the shadow map passes themselves (as the `shadowdebug` console command does), the Low shadow level, the Low shadow filter, screen-space shadows and reflection shadows. Together the first three show whether shadows cost most in drawing the casters, in the passes or in sampling the maps.

Either way, a step whose setting already has that value is skipped, and the report says so. The report also shows how much the GPU time changed while the device warmed up.

- Turn on **Compare Preserve Drawing Buffer** to also compare the two `preservebuffer` settings: halfway through, the editor reloads by itself, reopens the project and measures everything again with the other setting, then puts yours back. The report holds both rounds and compares them. It is off by default.
- Choose **Cancel** in the status bar to stop at any point; the report keeps what finished.
- The report warns when the device was still warm from a check that ended less than ten minutes earlier, and when the GPU was too busy for the costs to add up (Remove One).

A Breakdown takes about 10 minutes, or 20 with the comparison; keep the device awake and plugged in.

Profile shows what each feature costs the GPU at your device's own quality settings, and where the draw calls go. It plays the main scene as Play does, without changing the quality level or the frame rate cap, and holds the camera still at three fixed views while it measures: a light one (few objects), a heavy one (many objects, no mirror in sight) and one facing the mirrors and capture screens. At each view it measures every change between two unchanged measurements from the same view, without moving the camera:

- light view: the world hidden, shadow maps not redrawn (all of them, then only the sun's, then only the other lights'), shadow maps drawn at half their size, all four effects that need the extra scene pass off, and every extra scene pass off at once (the world drawn once)
- heavy view: the world hidden, shadow maps not redrawn, all four effects that need the extra scene pass off, that extra scene pass drawn a second time (whole, then into a single pixel, which says whether it costs its objects or its pixels; the report ranks these after the savings, and their increase is what the pass costs), and the world drawn once
- mirror view: captures off, mirrors showing no reflection, and the world drawn once

Each row also lists what its change compiled (shaders first drawn, long frames, new programs and how long it took) apart from the frames it measured.

Profile never turns shadows off as a whole or changes the shadow level, so the shadow textures stay as they are and a device with little memory is not asked to allocate them again.

The heavy view is measured again at the start, throughout and at the end, unchanged; the report's drift lines show how much the device slowed or sped up over the run (a warm tablet slows down), so you can discount it. Each change is shown with the two measurements around it; when those two differ by more than the change itself, the row says **UNSETTLED** and its number means little. Every row is marked **FAST** or **SLOW** against the best its view managed, and a change whose two unchanged measurements are in different states is listed as straddling a state change instead of being ranked. Profile holds the session's resolution scale for the whole run and says which in the report. The views are cameras in the Feature Test starter's main scene; if your Feature Test project has none, Profile stops and asks you to create the project again.

The report ranks the features at each view by the GPU time they save (frame time lands on whole display refreshes, so GPU time is the steadier figure) and also shows the CPU time each saves, what limits each frame (the CPU, the GPU or the display), the draw calls each part of the frame made (the split `stat draws` shows), and how many objects draw together through instancing and why the rest do not. A feature your settings already have off says **no setting changed**. Each row also shows the share of frames the scene held while it was measured and why. Some scenes hold a share of their frames all the time: Profile measures that share while it warms up and, after each change, waits only until the scene is back to about that share, so it still finishes. Profile puts every setting and the touring camera back afterwards and says **NOT RESTORED** if a setting did not come back. After each measurement Profile also draws a few frames one at a time and times each part of the frame, records which render passes the frame was made of, and times a fixed test load; where a device runs fast and slow with nothing changed, the report compares the two and says whether the frame itself, the shadow maps or the whole GPU differed. Each row also shows how many frames took one, two, three or more display refreshes, and the report shows how long each kind of graphics call keeps the browser waiting in each frame. It takes about 10 to 12 minutes; keep the device awake and plugged in.
