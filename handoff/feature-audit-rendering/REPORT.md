# Report: rendering features and the Particle Graph

**Stopped at a checkpoint, as asked.** Every fault begun is finished with its test or listed for a decision; nothing is half made. The rows not reached are in the last section, [Not reached](#not-reached).

Branch `agent/feature-audit-rendering-s10c`, cut from `7a103c31`. **To take:** every commit but those whose message starts "Handoff only" (one near the start, one at the end). No pull request, no issue. Nothing here is merged. All pictures and readouts are from software rendering; no graphics card or tablet was used.

Sub-agents did the audit and the fixes, each from a written plan. I read every change and ran the checks again on the joined branch. Skills used: babylonjs, writing-tests.

## In short

- **Fixed: 15 plain faults**, one commit each with its test, and one wrong Inspector text. The list is below.
- **Corrected: about 40 page sentences**, in four commits and with the fixes.
- **For the owner to decide: seven faults** whose fix changes how scenes look or behave. The first two matter most:
  1. **Reflection Probes do nothing in most rooms**, and sometimes light the wrong objects.
  2. **A Foliage drag plants 4 to 8 times the Density set.**
- **All 98 Particle Graph node pages hold.** The names, types and defaults of the Material node pages hold too.

## For a decision

### 1. Reflection Probes do nothing in most rooms

**Page:** "Each surface reflects the probe whose box contains its centre", and a probe captures static actors such as Meshes.

**What happens:** two faults, and either alone stops a probe.
- Boxes, spheres and the other basic shapes are drawn in batches, and a batch takes the probe whose box holds the **world's origin**, not its own place. A room 30 m away gets nothing: a ball reads 100.3 with the probe off and on. With the room at the origin, a ball in the open 30 m away wrongly goes dark (100.5 to 42.0).
- In Play, a probe captures none of the actors made with **Place Actors**, since only the plain `Actor` class counts as static.

**To reproduce:** place a closed room of Meshes away from the origin, with a Reflection Probe, and press Play. The existing test passes because its room stands round the origin and is made of plain Actors.

| Before | With both fixed (trial) |
| --- | --- |
| ![Before](room-before.png) | ![After](room-after.png) |

- **a. Fix both (recommended).** Rooms with a probe get darker and warmer, as they should. In this room: 9 batches to 11, 16 draws to 17, no difference in time that could be told on software rendering.
- **b. Fix both behind a project setting.** No scene changes, but the setting would only hide a fault.
- **c. Say so on the page.** Probes would then be of little use.

The trial is in [reflection-probes-trial.patch.txt](reflection-probes-trial.patch.txt), not for merging as it stands: it looks through every batched shape each frame, and imported models' levels of detail were not checked. Three smaller things belong with it: a probe on a hidden actor is off in the viewport but on in Play, a probe whose last static mesh goes keeps its old image, and Mirrors on **Moving Actors** draw placed walls live for the same reason (by reading).

### 2. A Foliage drag plants 4 to 8 times the Density

**Page:** "Instances per square metre. Default 0.25." A click is right. A drag dabs every fifth of the radius, and each dab plants the whole Density again.

| Density set | A drag plants now, per m² | With the trial |
| --- | --- | --- |
| 0.25 (default) | 1.05 | 0.27 |
| 0.05 | 0.39 | 0.06 |
| 1 | 1.87 | 0.79, held back by Minimum Spacing |

| Now, 0.25: 170 trees | Trial, 0.25: 56 | Trial, 1: 160 |
| --- | --- | --- |
| ![Now](foliage-before-density-0.25.png) | ![Trial](foliage-after-density-0.25.png) | ![Trial at 1](foliage-after-density-1.png) |

- **a. Make the number true and the default 1 (recommended):** a default stroke looks about as it does now.
- **b. Make it true and keep 0.25:** strokes come out much thinner.
- **c. Keep it and say so on the page.**

Painted scenes keep their plants in every case. Trial: [foliage-density-trial.patch.txt](foliage-density-trial.patch.txt).

### 3. Each water body draws only four Water Removal Volumes

Confirmed in pixels: with six, four holes are drawn, those nearest the **water's** centre. So a boat the player stands in can show water inside, while buoyancy finds none. The page now says so.
- **a. Choose the four nearest the camera, with a message in the editor when more reach one body (recommended).** No cost to draw; a far hull may fill as the camera moves.
- **b. Eight places instead of four.** 20 more uniform vectors in each water program, up to twice the tests inside the volumes' box; not measured. It only moves the limit.

### 4. Bloom Threshold is not the brightness it says, in Scene Linear

A surface of brightness 4 glows the same at Threshold 3.9, 10 and 20, and stops only at 22: a Threshold T acts as T^(1/2.2). At 1, which every new 3D project has, it is right.
- **a. Compare the number as written (recommended).** Projects above 1 glow less, below 1 slightly more; at 1 nothing changes.
- **b. Describe the curve on the page.**

### 5. A Color Tint above 1 turns colors wrong on the GPU

Color (1, 0.5, 1) with a tint of 1.01 bakes red as 1 of 255 instead of 255: it wraps round. The CPU path is right and can glow. Clamping both would dim that, so it was not done.
- **a. A float texture for colors above 1 (recommended).** Both paths agree. Four times the memory of a 256-texel texture; to be tried on a tablet first.
- **b. Clamp on the GPU only.** The smallest change; tints above 1 then do nothing there.

### 6. Water below the surface

- **A Water Removal Volume wholly under water keeps nothing dry**, so an underwater room still counts as water. Below a hull at the surface, on the other hand, a diver finds no water at any depth. Testing the position too would mend both for queries and floats, not the drawing; floats there now would change.
- **Sample Water Surface finds water below a body's floor**, such as in a cellar under a puddle. Recommended: a Water Depth output, which breaks no script.

Both pages say what happens now.

### 7. An effect on a bone jumps to its actor when the parent is destroyed

Only in Local Space. Recommended: the renderer keeps the last place drawn. Not urgent.

## Fixed

In order of how much a user would mind. "Failed first" holds for every test but where noted.

| Fault | Commit | Test (local time) |
| --- | --- | --- |
| A hidden Atmosphere kept tinting the sun and the fog, frozen: hide the sky at night, and the day stayed dark | `6fdd46b2` | unit, 0.12 s |
| Setting Particle System from a graph cut the effect and played nothing with Play on Start off; setting Order in Layer restarted a stopped effect | `796b37bb` | unit, 15 ms |
| A short Once effect emitted nothing when a frame was long, such as an explosion on a slow frame | `fd40e8b5` | unit, 8 cases, 74 ms |
| Y Axis and Stretched particles in Local Space faced the wrong way on the GPU: 2 pixels wide instead of 24, 100 m from the origin. Stretched ignored a turned actor on the CPU as well | `c1aa183f` | 2 unit, 28 ms; browser, 3.0 s, run only after the fix |
| Automatic Water Buoyancy ignored Gravity Scale: at 2 a body sank, at 0 it was thrown out of the water | `beb395aa` | unit, 3 cases, 149 ms |
| A Rectangular Area Light gave no light under an orthographic camera facing the surface | `4b955fff` | browser case, spec 21 s; seen failing in PBR, not in CEL |
| The foliage brush planted on the boxes of Fog Volumes, Decals, Reflection Probes and Water Removal Volumes, and the plants floated in Play | `816fa52e` | unit, 4 cases, 54 ms |
| A tweened actor flashed at the other Portal for one frame and went on behind the first | `7e8fc266` | unit, 38 ms |
| A Portal that lost its exit kept its last picture instead of going black | `2d69be6b` | unit, 3 cases, 12 ms |
| A lamp in a Fog Volume lit no fog when four other lamps stood nearer the camera | `2fb3d0c8` | unit, 11 ms |
| An effect that waited to become ready lost its timing: all its bursts came at once | `715ace03` | unit, 71 ms |
| A shot fired within a frame's way of a Portal missed it | `ff783ade` | unit, 41 ms |
| Speed Limit's Damping was described the wrong way round | `4c648a0f` | none, text only |
| With several fill lights, Play could keep another one than the editor after a toggle | `95983cff` | unit, 9 ms |
| A finished effect kept without Auto Destroy stayed for good when its parent went | `5dce5624` | unit, 52 ms |
| A capture asked for while disabled ran later, when enabled | `9f9bd272` | unit, 2 cases, 5 ms |

(The Damping text is not counted among the 15.)

**What these change beside the fault:**
- A graph that sets a Particle System in Begin Play with Play on Start off now plays it, as the page says.
- The Feature Test's smoke, a Y Axis effect in Local Space, now faces the camera on the GPU.
- With an explicit Volume, a floating body whose Gravity Scale is not 1 is held a little differently.
- Fog in a scene without Scene-Wide Fog can gain light where lamps were crowded out.
- While a world has a Portal, the runtime keeps one pose per actor.

**For the merge:** `c1aa183f` changes the Babylon patch, as `agent/disposed-instance-pose-s9c5` does, so whichever comes second has to make the patch and its lock entry again (`pnpm patch-commit`). `agent/shadow-cascade-border-s9c6` changes other parts of `haptic-lighting-shader.ts`, and the same reference page.

## Pages corrected

Commits `504d40ff`, `dcdd102e`, `482b519a` and `123c9410`. Among them: which way a current of 0 degrees flows; that an empty Water field follows the Water Style; that a sculpt brush smaller than a cell does nothing; what Pre Warm leaves out; that a negative scale launches particles the other way; that Fast captures leave out Decals; why a Depth Pass looks black at the default Far Clip; that a Fog Volume no lamp reaches only darkens; defaults and units of ambient occlusion and reflections; that Set Post-Processing Quality does not decide about scene-wide fog.

A Timeline that carries an actor's Location across a Portal does not go through, and the page now says so instead of promising it.

## Seen but not settled

- **Large World Rendering** (off by default): Y Axis and Stretched particles probably face the wrong way there still. By reading; needs a look in pixels.
- **Slow currents hardly move floats on water without waves.** The physics engine holds slow bodies back; keeping them awake did not help. The page says to use waves or a faster current.
- **A fill light whose component is rebuilt during Play** takes its place by when it was made. By reading.

## Checks

On the joined branch: the unit files of everything changed with the always-run files, type checks of the renderer, the runtime and the editor, eslint, tooling tests (283), hygiene, and fourteen browser specs around the fixes (portals, particles, lights, fog, captures, foliage, water cut, probes): 38 passed, 1 skipped, 3 timed out.

**The three that timed out are not from these changes.** They are the Fog Volume cases of `spatial-effects.spec.ts`, which also time out here on untouched `7a103c31`: software rendering is too slow for them. So the fog fix has its unit test and the audit's own pixel runs, but not those three specs. They should pass in the normal checks before a merge.

## Ledger

"Executed" means a test ran, "reading" that the code was compared with the page. P particles, L lights and post-processing, V views, W world; D after the letter is a fault of the page. Faults named here are the ones above; every page fault is corrected.

### Node pages

| Page | What checked it before | What was checked | Result |
| --- | --- | --- | --- |
| docs/scripting/particle/ (98 node pages) | node evaluation and realisation unit tests | Every page against the node catalog: names, types, defaults, ranges, accepted types. Executed: shapes and their directions, range clamping, Condition, rounding, invalid results, Lerp, Smooth Step, Time with Pre Warm and after stopping, Scaled Direction in both Spaces, every per-particle value wired into Emit Rate | holds |
| docs/scripting/material/ (all node pages) | documentation tests for presence | Every pin's name, type and default against the catalog | holds; what the water nodes draw was not run |

### Particle systems and components

| Page | What checked it before | What I checked now | Result |
| --- | --- | --- | --- |
| docs/graphics/particles.md | p17-particles, particle-graph and particle-launch specs; particle-service, -lifecycle, -system-factory, -basic-emitter unit tests; Feature Test | Executed: Once and bursts at four frame lengths, waiting to start, Pre Warm, Speed Limit, Drag. By reading: module table, value modes, defaults and ranges against PARTICLE_VALUE_SPECS; GPU shaders against the CPU functions, line by line for motion, size, color, rotation, limit and drag | P1, P3, P4, PD1, PD5, PD6. Value modes and defaults hold |
| docs/assets/particle-emitter.md | particle-emitter-panels, particle-parameters unit tests, preview tests | Executed: bindings, shared name, burst scale at Capacity, tint texels | P3, P5, P6, P9, PD1, PD6, PD8. Rest holds by reading or existing tests |
| docs/assets/particle-graph.md | particle-graph.spec, particle-graph-panels and editing-context tests | Test titles only; graph runtime read where it shares the service | nothing found; editor claims not re-checked |
| docs/assets/particle-system.md | particle-system-panels tests, parameter conflict tests | By reading: Space, joining of parameters, conflicts. Turned and moving actor in Local Space on the GPU | P1. Rest holds by reading |
| docs/components/particle.md | particle-component, runtime-particles, parameter-bindings, lifecycle and scale tests | Executed: property writes while playing and stopped, Overlap, negative and uneven scale | P2, PD2, PD3, PD4, PD7. Pause, time dilation, hiding, scene change, ghosts: covered by existing tests, read only |
| docs/scripting/class/spawn-particles-at-location.md | runtime-particle-effects tests, Feature Test spawner | By reading: budget, layers, soft load | P7 (eviction, by reading). Placement in a streamed Scene not reached |
| docs/scripting/class/spawn-particles-attached.md | same | Executed: parent destroyed with a finished kept effect, and with a bone | P7, P8 |
| docs/scripting/class/event-on-particles-finished.md | runtime-particles, lifecycle tests | Executed: Stop after a finish reports nothing more; rest by reading | holds |
| docs/scripting/class/set-visibility.md, set-actor-hidden-in-game.md, set-game-paused.md, remove-component.md (particle sentences) | lifecycle hidden tests, time scale tests | By reading | PD9; rest holds |
| docs/scripting/material/particle-color.md | node-material-particles tests | By reading: default graph wires it to Particle Output | "white in the preview" not reached |
| docs/scripting/material/particle-output.md | shader-graph document tests | By reading | holds as far as read; unconnected white not reached |

P1: fixed, P2: fixed, P3: fixed, P4: fixed, P5: decision 5, P6: fixed, P7: fixed, P8: decision 7, P9: page.

### Lights, fog, sky and post-processing

| Page | What checked it before | What I checked now | Result |
| --- | --- | --- | --- |
| docs/graphics/lighting.md | haptic-lights, light-loop, cel-render-mode, render-scalability specs; scene-lighting and haptic-lights units; starter | Pixels: Intensity table (28, 260, 1400 and 2800 give 0.307 to 0.317 against 0.291 for 1 at 1 m), zero at Range, spot cones, CEL fully lit within 60 degrees at 1.5, CEL fog. Unit: sun handover, fills. Reading: budgets 6/32/64/256, 32/16/4/4 capacity, icons, Environment Rotation | L1, L4, L5; rest checked holds |
| docs/graphics/post-processing.md | spatial-effects, effects-compose, color-grading, color-pipeline, bloom-threshold, fsr-upscaling, anti-aliasing specs; scene-effects and render-settings units | Pixels: Exposure, Contrast, tone curves, White Balance and Tint at their ends, Vignette Weight and Color in both pipelines and CEL, Bloom Weight, Kernel, Scale and Threshold; Display Space ignores Exposure and Contrast. Reading: quality table, defaults, session over Scene over project | L3, LD3, LD4, LD5, LD6. Not reached: occlusion and reflection fields one by one, Sharpness, LUT. Inconclusive: Bloom Scale 0.05 showed no glow, but the test view is only 96 pixels wide |
| docs/graphics/sky-and-fog.md | horizon-haze, skybox-environment, spatial-effects specs; atmosphere-sky, fog-volumes and volumetric-lights units | Pixels: Fog Height and Falloff against the formula, Volumetric Distance, Intensity 0 to 2, Anisotropy both ways, light colour, Range, off, no scene-wide fog at Medium, volumes at all four levels, eight-volume limit. Unit: hidden sky, resolution scale | L1, L2, LD1, LD2, LD8; rest checked holds. Linear and Exponential distance fog: reading only |
| docs/graphics/shadows.md | many specs and units | Nothing | Not reached (light touch asked) |
| docs/components/light.md | light-property rows, light-writes, scene-illumination units | Pixels: colour, intensity, range, cones including Inner above Outer, disabling. Reading: Inspector, runtime and render paths for each property | Holds |
| docs/components/area-rect-light.md | area-light-authoring and haptic-lights specs; area-rect-light unit | Pixels: orthographic wall reads 0. Reading: ranges, +Z side, texture path, hidden actors | L4. Size, scale and side in pixels: not established, since every reading was 0 |
| docs/components/hemispheric-fill-light.md | scene-illumination unit, haptic-lights spec | Pixels: colour above and below, two fills, toggling, no fog light. Unit: Play order | L5, LD9, LD10 |
| docs/components/light-2d.md | surface-lighting spec; lights-2d and shadows-2d units; starter | Pixels: falloff, Inner Radius, cones 90, 270 and 360, Global lights adding, disabled. Reading: 16-light and 8-shadow limits, casters, hidden actors, script writes | Holds, but LD10. Sorting layers and shadows in pixels: not reached |
| docs/components/fog-volume.md | spatial-effects spec, fog-volumes unit, starter | Pixels: extinction against the formula, point-light and sun scattering close to the model, Edge Falloff 0, 0.5 and 1, very thin and dense | L2, LD7 |
| docs/components/skybox.md | skybox and atmosphere-sky units; skybox-environment, horizon-haze specs | Unit: hidden Atmosphere in editor and Play. Reading: defaults, ranges, sun choice | L1 |
| docs/components/post-processing-panel.md | scene-layer-post-process-panel spec, post-process-panels unit | Page read only | Not reached |
| docs/assets/skybox-creator.md | skybox-creator spec and unit | Page read only | Not reached |
| Class nodes: Set/Get Light Color, Intensity, Enabled; Is Light Enabled | light-writes unit | Reading: targets, finite and negative values, Get values | Holds |
| Class node: Set Post-Processing Quality | scalability units | Reading: structure fields | Node page holds; LD1 on the guide page |
| Class nodes: Set Rendering Effects, Vignette Color, Environment Lighting, Lighting Quality, CEL Shading, CEL Outlines, Anti-Aliasing | scalability units, render-scalability spec | Reading: structure fields and merge order | No fault found. Not executed in a running game |

L1: fixed, L2: fixed, L3: decision 4, L4: fixed, L5: fixed.

### Render Targets, Mirrors, Portals, Decals, Reflection Probes

| Page | Checked before by | Checked now | Result |
| --- | --- | --- | --- |
| graphics/render-targets.md | render-targets, render-target-quality specs; two unit files | Fast against High/Full with a decal (executed, pixels); depth and normal encoding, defaults, ranges (by reading) | fault V6; gaps VD2, VD3 |
| assets/render-target.md | same | defaults, size range (by reading) | holds; gap VD3 |
| assets/render-target-texture.md | unit (stable wrapper, fallback) | sampling, fallback, republish (by reading) | holds as far as read; Material preview black and Create from Assets not reached |
| components/render-target-capture.md | unit: lists, rates, actor filter, shown-by, disposal | request while disabled (executed); ranges, update rate, Capture Actors, ownership (by reading) | fault V7; the rest holds |
| components/mirror.md | mirror spec, three unit files | defaults, ranges, budget, rate, exclusions (by reading); static set behind Moving Actors (set executed, drawing by reading) | fault V2 for Moving Actors; the rest holds |
| components/portal.md | portal spec; render and runtime unit files | unlinking, exit disabled or destroyed, tween, first move, fast body (executed); defaults, limits, recursion (by reading) | faults V3, V4, V5; gap VD4 |
| components/decal.md | unit: decal-pass, projection block | capture qualities (executed, pixels); hiding the component (executed, command stream); ranges, sorting, cull, fade formula, live changes (by reading) | page gap VD2 (V6); the rest holds |
| components/reflection-probe.md | reflection-probe spec (room around the origin, plain Actors only), unit | room off the origin, ball outside, placed classes, editor and Play (executed, pixels); hidden probe (commands executed); overlap by smallest volume, refresh, box from rotation (by reading) | faults V1, V2, V8; page wrong VD1 |
| scripting/material/decal-output.md | projection block unit | UV, tint, opacity and fade in the shader (by reading) | holds as far as read; Compiler Results warnings not reached |
| scripting/material/portal-output.md | portal spec | Emissive, Offset, stand-in (by reading) | holds as far as read |
| scripting/material/mirror-reflection.md and other Material nodes | mirror spec and unit | nothing | not reached |
| graphics/cameras.md | not surveyed | read only | not reached |
| class: capture-render-target | unit | executed | fault V7 |
| class: get/set-capture-*, get-render-target-mode, get-texture-render-target | render-targets.test.ts | setter validation, coupled clips (by reading) | holds as far as read |
| class: recapture-reflection-probes | unit | forced recapture, one probe a frame (by reading) | holds, within V1 and V2 |
| class: spawn-decal | unit: pool, fade, clock | defaults, clamping, pool sizes, late Material load (by reading) | holds |
| class: event-on-actor-traveled, event-on-portal-traveled | portal-travel.test.ts | nothing new | not re-checked |

V1: decision 1, V2: decision 1, V3: fixed, V4: fixed, V5: fixed, V6: page, V7: fixed, V8: decision 1.

### Landscape, Foliage, Water, Pixel Art

| Page | What checked it before | What I checked now | Result |
| --- | --- | --- | --- |
| components/landscape.md | landscape, landscape-mesh, scene-brush-input, landscape-collision and landscape-hydration tests; scene-modes spec | Defaults, limits, tools, LOD, picks, collision toggle: reading. Brush against cell size: executed | holds; WD2 |
| components/foliage.md | foliage, foliage-mesh, foliage-erase, scene-brush-input, scene-environment-panels tests | Density and drag, surfaces hit: executed. Group settings, cull, fade, shadow, editor view, 20,000 limit, Model deletion: reading | W2, W3; the rest holds |
| scenes/landscape.md | as above | Brush tables, tools, notes: reading and the runs above | W2, WD2 |
| graphics/geometry.md | not looked up | It names neither Landscape nor Foliage | nothing to check |
| material/landscape-coordinates, -height, -slope, -paint-layers | material-node tests, not opened | Adapters and default Tiling: reading | holds |
| start/units.md (Landscape UV line) | nothing found | Reading | WD5 |
| graphics/water.md | water-* unit tests, eight water specs, starter FT_World | Style table and rule, component settings, quality table (all four levels), blending, custom Material cut: reading. Removal and floating: executed | W1, WD3; quality table holds; reflections, refraction and foam looks not reached |
| assets/water.md | water, water-style, water-panels tests | Every field's default and range: reading | holds; WD3; the looks not reached |
| components/global-water-volume.md | water tests, water-seam spec | Table: reading. Script writes sent to the renderer in Play for all its members: executed | holds; WD1, WD4 |
| components/water-ocean.md | same | Table: reading. Script writes: executed. Flow Direction: executed | holds; WD1, WD4 |
| components/water-lake.md | same | Table: reading | holds; WD1, WD4 |
| components/water-river.md | water, water-handles, water-buoyancy tests | Table, handles: reading. Script writes, current: executed | holds; WD1, W7 |
| components/water-puddle.md | same | Table: reading. A float falls through a 10 cm puddle: executed | holds; WD1, WD4 |
| components/water-buoyancy.md | water-buoyancy tests | Table, one per actor, Movement conflict: reading. Automatic volume, density, drag, currents, offset, disabled, Gravity Scale: executed | W4, W7; the rest holds |
| components/water-removal-volume.md | water-removal, water-removal-mesh, water-query tests; water-cut spec (one volume) | Table and shape formulas in core and shader: reading. Six volumes, submerged volume, script writes: executed | W1, W5 |
| class/sample-water-surface.md | water-query, water-world tests | Below the floor, under a hull: executed. Outputs: reading | W5, W6 |
| class/set-water-style.md, set-water-quality.md | water-style tests and specs | Style easing (2.4 s, half sinking, half rising): reading | holds as far as read; Set Water Quality's node not reached |
| material/water-*.md (seven nodes) | water-node-blocks tests, water-template, -depth, -reflection, -cut specs | Pages read, not compared line by line | not reached |
| graphics/pixel-art.md | pixel-art tests, three specs, starter not checked | Defaults, limits, grid size, samples per level, memory figures: reading | holds as far as read; GPU times and looks not reached |
| class/set-pixel-art*.md | pixel-art tests, pixel-art-editor spec | Pages read; node defaults not compared | not reached |
| components/cable.md | cable-component, -simulation, -mesh, -runtime, -sync tests | Every default and range: reading | table holds; behaviour not reached |

W1: decision 3, W2: decision 2, W3: fixed, W4: fixed, W5: decision 6, W6: decision 6, W7: page.

### Not reached

- **Post-processing:** the fields of ambient occlusion and reflections one by one in pixels, FSR sharpness, the color grading table. Existing specs cover their main effect.
- **Shadows page, Post-Processing Panel, Skybox Creator, Cameras:** read, not run.
- **Particles:** sorting, blend modes, drawing in Scene Layers, Pre Warm on the GPU.
- **Water:** the looks of reflections, refraction and foam.
- **Pixel Art:** its look and GPU time.
- **Portals and probes** in streamed scenes; Decals on moving receivers; 2D shadows in pixels; WebKit.
