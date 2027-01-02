# Console

The console runs commands that change quality, control time, show debug views and inspect the running game.

## Open the console

- **Play** and **Preview Build:** tap **Debug Tools** in the toolbar over the game and choose the **Console** tab.
- **Simulate:** tap **Console** in the viewport's top right corner.
- **Any graph:** [Execute Console Command](../scripting/class/execute-console-command.md) runs a command line and returns its **Success** and **Output**.

Exported games have no console window. They still run commands from **Execute Console Command**.

The console fills the screen, or covers the lower half beside the game ([The debug tools](index.md#the-debug-tools)). The game keeps running while it is open, and pressing the game does not close it: use <kbd>Esc</kbd> or **Close**.

It lists the game's log, prints and your commands in the order they came. Errors and warnings are colored and marked with an icon, and the buttons at the top count them: tap one to see only the errors or only the warnings. **Copy Transcript** copies the lines that show and **Clear** empties the list.

The command field is ready to type in when the console opens. On touch devices it opens without the on-screen keyboard; tap the field to type. As you type, a list suggests commands, arguments and values: use the arrow keys to choose, <kbd>Tab</kbd> or a tap to complete, and <kbd>Enter</kbd> or **Run** to run. With no suggestions showing, the arrow keys step through earlier commands.

## Command syntax

- Arguments follow the command, separated by spaces: `slomo 0.5`. Put text with spaces in quotes: `possess "Hero Ship"`. A command given more arguments than it takes fails and names the first extra one.
- You can also name arguments: `slomo rate=0.5`.
- On/off commands accept `on` or `off` (also `true`, `false`, `1`, `0`, `yes`, `no`). With no argument they mean `on`. The on/off settings of `quality`, such as `quality shadows enabled`, take the same words but always need one. `collections` and `gpuprobe`, which have further words, take only their own and always need one.
- Commands that set a value print the current value when you leave the value out: `volume` prints the master volume, or says it follows the Audio Mixer when nothing in the session has set it. `framesinflight` and `gpuload` always need a value.
- What a command changes lasts for the session: nothing of it stays in the editor or in the next Play. Only `preservebuffer` is stored.
- For quality, frame cap and volume, `reset` returns to the values the session started with: `quality reset`, `framecap reset` and `volume reset` each reset their own setting. The next Play starts again from this device's **Engine Settings > Scalability** and your project settings; a packaged game starts from the Scalability baked in when it was packaged.

## Commands

**Debug only** commands work in Play, in Preview Build and in exports with **Bundle Debugger** on. Other exports reply that the command is not available in this build. All other commands work everywhere.

| Command | Arguments | Description | Debug only |
| --- | --- | --- | --- |
| `changescene` | scene | Loads a scene by its asset GUID or name. A Preview Build and an exported game know only the Scenes they contain ([what the game contains](../publishing/index.md#what-the-game-contains)). |  |
| `quality` | `low`, `medium`, `high`, `ultra` or `reset` | Sets every rendering quality group, or resets them (and the session's Anti-Aliasing Method and Occlusion Culling). No argument lists every group with its tier and the values in use; a group's own command with no argument lists that group. A group with a value of its own reads `custom`, with the tier it started from. |  |
| `quality shadows` | tier or `reset`; `budget` N or `auto`; `distance` N; `enabled` `on`/`off`; `screen` `off`/`low`/`medium`/`high`; `filter` `low`/`medium`/`high`; `reflections` `on`/`off` | Shadow quality, the number of shadowed lights, shadow distance in world units (100 to 100,000,000), shadows on or off, Screen-Space Shadows, **Shadow Filter Quality**, and [Reflection Shadows](../graphics/shadows.md#shadows-in-reflections). |  |
| `quality resolution` | tier or `reset`; `scale` 0.25 to 1; `pixelArtSamples` 2 to 4 | Render resolution quality, the fraction of the output size the world draws at, or the samples a side that a [Pixel Art](../graphics/pixel-art.md) game pixel is chosen from. |  |
| `quality textures` | tier or `reset` | Texture quality. |  |
| `quality materials` | tier or `reset`; `qualitySwitch` `low`/`medium`/`high`/`ultra` | Material quality: the input every [Quality Switch](../scripting/material/quality-switch.md) node takes. |  |
| `quality geometry` | tier or `reset`; `lod` `on`/`off`; `distance` 0.25 to 4; `mirrors` `everything`/`movingActors`/`environment`; `occlusion` `on`/`off` | Geometry quality: automatic Model LOD, its switch distance scale, and the most every [Mirror](../components/mirror.md#cheaper-reflections) draws live (**Mirror Reflections**). `occlusion` overrides the project's Occlusion Culling for the session; `quality reset` and `quality geometry reset` return to the project's. |  |
| `quality water` | tier or `reset`; setting and value | Water rendering quality, or one water setting (see below). Buoyancy is unaffected. |  |
| `quality postprocessing` | tier or `reset`; `ambientOcclusion`, `reflections` or `volumetricLighting` `on`/`off`; `antialiasing` `low`/`medium`/`high` (Anti-Aliasing Quality); `ambientOcclusionDetail` or `volumetricDetail` `full`/`reduced` | Post-processing quality, whether the tier allows one effect, the [Anti-Aliasing Quality](../graphics/post-processing.md#anti-aliasing), or how much of an effect's work it runs ([Detail](../graphics/post-processing.md#quality)). An effect still runs only where the project turns it on. |  |
| `quality lighting` | tier or `reset`; `budget` N or `auto` | Lighting quality and the number of local lights. |  |
| `antialiasing method` | `msaa`, `fxaa`, `off` or `reset` | Overrides the project's [Anti-Aliasing Method](../graphics/post-processing.md#anti-aliasing) for the session; `reset` returns to the project's, as `quality reset` does. No argument prints the method in use. |  |
| `framecap` | fps or `reset` | Limits the frame rate. 0 or less follows the display's refresh rate. `reset` returns to the project's [Play Frame Cap](../graphics/index.md#frame-cap). With no argument it prints the cap in force, with `Automatic` after it while the project's **Automatic** setting chose it: `framecap 0 (display refresh rate, Automatic)`. |  |
| `volume` | 0 to 1 or `reset` | Sets the master volume, like [Set Global Volume](../scripting/class/set-global-volume.md). `reset` returns to the Audio Mixer's own master volume. With no argument it prints the volume last set by either. |  |
| `quit` |  | Stops the session. Play and Preview Build close and return to the editor. An exported game does what [Quit Game](../scripting/class/quit-game.md) does: a desktop game closes its window. |  |
| `help` | command name | Lists every command, or shows one command's arguments. |  |
| `pause` |  | Pauses the game. | Yes |
| `resume` |  | Resumes the game. | Yes |
| `unpause` |  | Same as `resume`. | Yes |
| `step` |  | Advances one tick and pauses, also when the game was running. | Yes |
| `slomo` | rate, 0 to 8 | Slows or speeds up game time, particles included. 1 is normal speed; 0 freezes time. | Yes |
| `gc` |  | Collects the objects made by Create Object that nothing refers to, at the end of the current tick. See [Objects and lifetime](../scripting/object-lifetime.md). | Yes |
| `gc stats` |  | Prints how many created objects are alive and what the last collection found and took. | Yes |
| `freecam` | `on`/`off` | Flies a separate camera while the game keeps running. It starts at the view you see, with the same position, look direction and lens, without camera shake and with the horizon level. Pointer, touch and WASD move the camera, and in Play an on-screen fly stick appears; a gamepad still controls the game. `off`, `possess` or `changescene` return to the game camera. | Yes |
| `possess` | actor name or GUID | Views the game through that actor's camera. | Yes |
| `showfps` | `on`/`off` | Shows or hides [Stats](index.md#stats): the frame rate and frame time. | Yes |
| `stat unit` | `on`/`off` | Shows [Timing](index.md#timing) in Stats: each part of a tick against the frame budget, and game frames and physics steps per second. | Yes |
| `stat memory` | `on`/`off` | Shows [Memory](index.md#memory) in Stats: textures, geometry, created objects and what the device reports. | Yes |
| `stat draws` | `on`/`off` | Shows [Rendering](index.md#rendering) in Stats: draw calls and the passes that drew them, meshes, textures, render times and first shader draws. | Yes |
| `stat threads` | `on`/`off` | Shows [Threads](index.md#threads) in Stats: message traffic, actor count and tick count (game frames run since Play started). | Yes |
| `lightsdebug` | `on`/`off` | Shows which lights illuminate and which cast shadows. For the sun it lists each shadow cascade: where it ends, its shadow texels per metre, and how often a pixel reads the shadow map, first at a shadow's edge and then away from one, as in **9/5**. With **Contact Hardening (PCSS)** the second number is for fully lit places only: inside a shadow a pixel takes the first. In brackets follow the distances from which that changes, as the cascade's edges soften and it is mixed into the next. In CEL every shadow takes four reads; water takes four in PBR too, which the list leaves out. | Yes |
| `showocclusion` | `on`/`off` | Shows what occlusion culling sees: solid shapes, light when near and dark when far, and how many objects it skips. | Yes |
| `freezeocclusion` | `on`/`off` | Keeps skipping what the current view hides while you move the camera, to check what occlusion culling skips. | Yes |
| `wireframe` | `on`/`off` | Draws meshes as wireframes. | Yes |
| `postprocessing` | `on`/`off` | Turns all post-processing off or back on, to measure what it costs. | Yes |
| `rendertargets` | `on`/`off` | Pauses or resumes Render Target Captures that capture every frame, to measure what they cost. Their textures keep their last image; manual captures still capture when asked. | Yes |
| `waterstyle` | a [Water Style](../graphics/water.md#water-style), such as `storm`, or `reset` | Shows the water with another Water Style for the session. `reset` returns to the Scene's or the project's. No argument prints the style in use. | Yes |
| `waterdebug` | part, `on`/`off` | Turns one part of water off or back on for the session, to measure what it costs: `water` (every water surface), `prepass` (its depth pre-pass), `lighting` (drawn unlit), `shadows` (the shadows it receives), `waves` (the per-pixel waves; the surface still moves) or `foam` (shore, contact and edge foam). The Feature Test Check's Water Breakdown reads it. | Yes |
| `shadowdebug` | part, `on`/`off` | Turns one part of shadow drawing off or back on for the session, to measure what it costs: `casters` (nothing is drawn into the shadow maps, which are still bound and cleared every time they would draw), `passes` (the shadow maps are not drawn at all and keep what they last held), `sunpasses` or `localpasses` (the same for the sun's shadow maps alone, or for the spot and point lights' alone), `atlasfit` (off: the texture every shadow map is drawn into is one size larger, with the same maps in it, to measure what its size alone costs), `fulltiles` (off: every shadow map is drawn at half its size, a quarter of its pixels, with the same lights and objects, so shadows look blurrier), `depthclamp` (off: the sun's shadow maps keep objects that lie between the sun and the view by clamping them in the vertex stage, not with the GPU's depth clamp or per pixel; a triangle crossing that boundary may cast a slightly different shadow), `farcascades` (off: the sun's far shadow maps are redrawn in every second frame only, so a moving object's distant shadow may lag a frame), `wholepages` (off: when something moves, a phone, tablet or Apple computer redraws only the part of the shadow maps it covers, as other computers always do, and not all of them; the shadows look the same) or `cappedskip` (the one part that is off to begin with. On: where one of the sun's cascades meets a much coarser one, the coarser one is read only along the first one's shadow edges and not for every pixel, which costs less, but the outer part of its wider edges appears all at once at the border). The Feature Test Check's Shadows Breakdown and Profile read it. | Yes |
| `worlddebug` | part, `on`/`off` | Turns one share of drawing the game world off or back on for the session, to measure what it costs: `world` (no world object is drawn), `lighting` (surfaces show their base color with no light), `shadowtaps` (shadow maps are still drawn but nothing looks shadowed), `locallights` (only the sun, sky light and environment light the world) or `shading` (every surface one flat grey). The picture is wrong while one of these is off. Two more leave the picture as it is and add work instead: `geometryonce` (off: the depth and normals pass that screen-space effects read is drawn a second time) and `geometryoncescissor` (off: that second pass draws its objects into a single pixel, so it costs their vertices but almost no pixels). `spritebatching` (off: every 2D sprite in the game world draws on its own instead of in shared batches, and sprites made afterwards too, with the picture unchanged; back on, sprites made afterwards batch again) sizes what sprite batching saves. `spriteorder` (off: a see-through Sprite shows over an opaque one of its Z-Order that should cover it) sizes what keeping [their order](../2d/index.md#draw-order) costs. | Yes |
| `gpudebug` | part, `on`/`off` | Draws with one of the frame's savings (on, the default) or the longer way it replaced (off), to measure on your device what each saves. The picture stays the same or nearly so. The console says what is drawn instead. `leangeometry`: the depth, normals and reflectivity that screen effects read are drawn again for every object, and reflections are worked out even where nothing reflects; `geometryseed` and `reflectiongate` switch those two apart. `mergedcompose`: ambient occlusion, reflections and fog get a full-screen pass of their own. `bytedisplay` and `packedbloom`: the final color image and bloom's images take twice the memory. `foggedbloom`: bloom ignores fog. `blendeddepth`: ambient occlusion and fog no longer see water and other see-through surfaces. `mirrorscissor`: each [Mirror](../components/mirror.md) draws its whole image, not only the part that shows. `targetdepth`: mirrors, water reflections and Fast captures store their depth. `sharedlevels`: spheres, light Models drawn many times and light foliage draw at full detail, and other foliage changes detail by distance. `glstate`, `uniformvalues` and `vertexarrays`: the game sends the GPU settings, values and vertex layouts it already has, which costs the CPU time and leaves the picture exactly the same. | Yes |
| `fsrdebug` | `output device`/`output view` | Chooses where Play's upscale ends: at the game view's own size, with one copy filling the output (`view`, the default), or at the output (`device`; with Scene Layers that is the device's resolution). Use it to measure what upscaling and sharpening at the device's resolution would cost. | Yes |
| `layerdebug` | `clears on`/`clears off`, `skipclears on`/`skipclears off`, `mixtextures on`/`mixtextures off` | `clears`: clears depth and stencil before each Scene Layer drawn over the world (`on`, the default) or leaves them (`off`), to measure what the clears cost. With them off, a layer whose meshes use depth may draw differently. `skipclears`: leaves out only the clears that would change nothing, because nothing has used depth since the last one (`on`, the default), or clears before every layer (`off`); the picture is the same either way. `mixtextures`: one draw of a layer reads a single image, font page or the shared page of small images (`off`, the default), or up to four different ones (`on`), to measure what sharing draws saves and costs; the picture is the same, and `stat draws` shows the draw calls under **Layers**. | Yes |
| `renderreset` | `graph`/`shadows`/`idle` | Resets one part of Play's rendering with no setting changed, to see whether the frame rate follows it: rebuilds the frame's render passes (`graph`), releases every shadow map and makes them again (`shadows`), or draws nothing for 3 seconds (`idle`). The Feature Test Check's Profile uses it. | Yes |
| `scenelayers` | `on`/`off` | Shows (on, the default) or hides every Scene Layer in Play, so the frame is drawn at the game world's resolution alone, to measure what drawing the layers at the screen's full resolution costs. The Feature Test Check's Profile reads it. | Yes |
| `discardsamples` | `on`/`off` | Discards the anti-aliasing (MSAA) samples of each frame once nothing reads them any more (on, the default), which saves memory traffic on a tablet or phone GPU, or keeps them (off) to compare. The picture is the same. | Yes |
| `holdframes` | `on`/`off` | Holds back a Play frame that would draw exactly the picture already on screen, so a game at rest gives the GPU nothing to do (on, the default), or gives the GPU every frame until the session ends (off). If something looks stale, turn it off: if it still does, holding frames is not the cause. Editor viewports are not affected. | Yes |
| `allocations` | `on`/`off` | Counts the memory the page and the game allocate in buffers, messages and uploads, and writes both tables to the log every 15 seconds: how much each second, and which code allocates it. It also lists the code that empties Maps and Sets, whose old memory Safari keeps until its next full garbage collection, and counts the garbage collections. Slows the game while on. | Yes |
| `collections` | `on`/`off`/`nudge` | Counts how often the browser collects garbage in the page and in the game, and how many of those were full collections. The Feature Test Check's Soak turns it on and shows the counts in its rows; nothing else shows them, but `allocations` writes them to the log. `nudge` is an experiment for Safari: it makes and drops large empty buffers until the browser has run one full collection, and logs how many it took. | Yes |
| `gpubusy` | `on`/`off` | Starts (or restarts) or stops measuring how long the GPU spends on each frame, independently of display pacing. The Feature Test Check's Breakdown and Profile read it. | Yes |
| `gpuprobe` | `on`/`off`/`serial`/`burst`/`timers` | Probes what the GPU is given each frame. `on` starts (or restarts) recording every frame's render passes, clears, copies and shadow map redraws; `off` stops it. `serial` draws a few frames one at a time, each after the GPU has finished the last, timing each stage of the frame, then times a fixed test load. `burst` lets a few frames queue up without waiting and reports the time between their completions on the GPU, which does not round to the display's refresh. `timers` times each stage and each render pass on the GPU over the next frames, where the browser offers GPU timers (Chrome on Windows does; Safari does not, and it then says they are absent). The Feature Test Check's Profile reads them. | Yes |
| `gpuload` | `0` to `64` | Adds a fixed amount of GPU work to every drawn frame, which reads nothing of the scene, to see how a device holds a sustained load whatever the scene draws. A unit takes about 3 ms on an A16 iPad at full speed. `0` stops it. Without a value it prints the amount in use. | Yes |
| `framephase` | `afterupdate`/`animationframe`/`default` | Shows or sets when Play draws each frame. `afterupdate`, the default, draws once the browser has updated the page, so the GPU goes from one frame to the next without a gap, which keeps an iPad's GPU from slowing down; a frame then appears one display refresh later when the game already holds the display's rate. `animationframe` draws in the browser's own animation frame. `default` returns to Play's own. Without a value it prints the one in use. | Yes |
| `framepacing` | `timer`/`everyframe`/`default` | Shows or sets how Play waits for its next frame when the [frame cap](../graphics/index.md#frame-cap) is half the display's refresh rate or less, such as 30 on a 60 Hz display. `timer`, the default, waits on a timer and asks the browser for one animation frame just before the game's next frame. `everyframe` asks for an animation frame at every refresh and does nothing in those between two game frames; on an iPad that makes later frames come late. With a higher cap, or none, both do the same. `default` returns to Play's own. Without a value it prints the one in use. | Yes |
| `framesinflight` | `off`/`2`/`3` | How many drawn frames may wait for the GPU before the next frame skips drawing (2 by default). A skipped frame keeps the previous image on screen while the game keeps running. A loading scene's first frame always draws. `off` draws every frame. Without a value it prints the one in use. **Stats** (`stat draws`) shows frames in flight and skips, and Feature Test reports state the mode. | Yes |
| `preservebuffer` | `on`/`off` | Keeps (on, the default) or drops the rendering canvas's image between frames, to compare presentation cost. Stored in the browser and applied after the editor reloads or the project is reopened. The Feature Test Check's Breakdown compares both settings by itself and puts yours back. | Yes |
| `showbounds` | `on`/`off` | Draws the bounding box of each mesh. | Yes |
| `actorboundingbox` | `on`/`off` | Same as `showbounds`. | Yes |
| `showcollision` | `on`/`off` | Draws the physics collision shapes. | Yes |
| `debugphysics` | `on`/`off` | Same as `showcollision`. | Yes |
| `shownav` | `on`/`off` | Shows the NavMesh and NavMesh Blockers, Dynamic ones where they are now. | Yes |
| `shownavdebug` | `on`/`off` | Same as `shownav`. | Yes |
| `showpathfinding` | `on`/`off` | Shows each agent's current path, corners and destination. | Yes |
| `shownavagent` | `on`/`off` | Shows agent bounds, paths, names and movement state. | Yes |
| `behaviourtreedebug` | `on`/`off` | Opens the Behaviour Tree Debugger with live node states and Blackboards. An exported game has no such window. | Yes |
| `showaudiodebug` | `on`/`off` | Lists the sounds playing, with their volume, pitch, distance and, for 3D sounds, the volume their distance leaves (`atten`). | Yes |
| `dumpactors` |  | Prints every actor with its name, class, GUID and position, rounded to four decimals. | Yes |
| `inspect` | actor name or GUID | Prints an actor's position and variables. The name must match exactly and belong to one actor; otherwise the command fails. With no argument it uses the actor selected in the Play Inspector, and fails when none is selected. | Yes |
| `destroyactor` | actor name or GUID | Destroys an actor for this session. | Yes |
| `dumplog` |  | Prints the session log. | Yes |
| `snapshot start` |  | Starts a trace, like **Record** in the Profiler's [Traces](profiler.md#trace-recording). Not in a Simulation. Of no use in an exported game, which has no Profiler to show it. | Yes |
| `snapshot stop` |  | Stops the trace and keeps it. | Yes |
| `profile start` |  | Starts a performance recording, like **Record** in the [Profiler](profiler.md#record-performance). Console window only. |  |
| `profile stop` |  | Stops the performance recording and opens its **Summary**. Console window only. |  |
| `capture frame` |  | Captures the render stages of the next frame, like **Capture** in the Profiler's [Frame](profiler.md#capture-a-frame) view. Console window only. |  |

**Console window only** commands work when you type them in the console window during Play or Preview Build. The editor runs them, so **Execute Console Command** and exported games do not have them.

Actor names must match exactly and belong to one actor; use the GUID when names repeat.

**Water settings** for `quality water`: `shadingDetail` (`low` to `ultra`), `meshDensity` (0.5 to 1.5), `contactResolution` (256 to 1024), `refraction` (`on`/`off`), `refractionScale` (0.25 to 1), `reflections` (`sky`, `screenSpace` or `planar`), `reflectionSteps` (4 to 32), `planarScale` (0.25 to 1), `fftSize` (64, 128 or 256) and `fftCascades` (1 to 3). For example: `quality water reflections planar`.

## Your own commands

Create a Class whose parent is **Debug Command** and add [Event On Command Run](../scripting/class/event-on-command-run.md). Set its **Command Name**, **Description**, **Category** and **Parameters** in the **Inspector**; each parameter becomes an output pin.

- Your commands work in every build, including release exports, and appear in suggestions and `help`.
- The names of built-in commands are reserved.
- Use them for game-specific cheats, such as god mode or giving items.

## Related

- [Debugging](index.md)
- [Graphics](../graphics/index.md)
