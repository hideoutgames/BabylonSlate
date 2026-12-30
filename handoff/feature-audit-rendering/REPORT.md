# Report: rendering features and the Particle Graph

**In progress: the ledger only.** Faults, fixes and corrected pages follow in later commits. Branch `agent/feature-audit-rendering-s10c`, cut from `7a103c31`. "Executed" means a test ran, "reading" that the code was compared with the page. All pictures and readouts are from software rendering.

Fault numbers: P particles, L lights and post-processing, V views (captures, mirrors, portals, decals, probes), W world (landscape, foliage, water). D after the letter is a fault of the page.

## Particle Graph nodes

| Page | What checked it before | What was checked | Result |
| --- | --- | --- | --- |
| docs/scripting/particle/ (98 node pages) | node evaluation and realisation unit tests | Every page against the node catalog: names, types, defaults, ranges, accepted types. Executed: volumes and directions of sphere, hemisphere, cone, cylinder, box and point; range clamping wired and unwired; Condition, rounding, invalid results, Lerp, Smooth Step | holds; attribute nodes in Emit Rate, Time with Pre Warm, Scaled Direction still to run |

## Particle systems and components

| Page | What checked it before | What I checked now | Result |
| --- | --- | --- | --- |
| docs/graphics/particles.md | p17-particles, particle-graph and particle-launch specs; particle-service, -lifecycle, -system-factory, -basic-emitter unit tests; Feature Test | Executed: Once and bursts at four frame lengths, waiting to start, Pre Warm, Speed Limit, Drag. By reading: module table, value modes, defaults and ranges against PARTICLE_VALUE_SPECS; GPU shaders against the CPU functions, line by line for motion, size, color, rotation, limit and drag | P1 (to execute), P3, P4, PD1, PD5, PD6. Value modes and defaults hold |
| docs/assets/particle-emitter.md | particle-emitter-panels, particle-parameters unit tests, preview tests | Executed: bindings, shared name, burst scale at Capacity, tint texels | P3, P5, P6, P9, PD1, PD6, PD8. Rest holds by reading or existing tests |
| docs/assets/particle-graph.md | particle-graph.spec, particle-graph-panels and editing-context tests | Test titles only; graph runtime read where it shares the service | nothing found; editor claims not re-checked |
| docs/assets/particle-system.md | particle-system-panels tests, parameter conflict tests | By reading: Space, joining of parameters, conflicts. Turned and moving actor in Local Space on the GPU | P1 (to execute). Rest holds by reading |
| docs/components/particle.md | particle-component, runtime-particles, parameter-bindings, lifecycle and scale tests | Executed: property writes while playing and stopped, Overlap, negative and uneven scale | P2, PD2, PD3, PD4, PD7. Pause, time dilation, hiding, scene change, ghosts: covered by existing tests, read only |
| docs/scripting/class/spawn-particles-at-location.md | runtime-particle-effects tests, Feature Test spawner | By reading: budget, layers, soft load | P7 (eviction, by reading). Placement in a streamed Scene not reached |
| docs/scripting/class/spawn-particles-attached.md | same | Executed: parent destroyed with a finished kept effect, and with a bone | P7, P8 |
| docs/scripting/class/event-on-particles-finished.md | runtime-particles, lifecycle tests | Executed: Stop after a finish reports nothing more; rest by reading | holds |
| docs/scripting/class/set-visibility.md, set-actor-hidden-in-game.md, set-game-paused.md, remove-component.md (particle sentences) | lifecycle hidden tests, time scale tests | By reading | PD9; rest holds |
| docs/scripting/material/particle-color.md | node-material-particles tests | By reading: default graph wires it to Particle Output | "white in the preview" not reached |
| docs/scripting/material/particle-output.md | shader-graph document tests | By reading | holds as far as read; unconnected white not reached |

## Lights, fog, sky and post-processing

| Page | What checked it before | What I checked now | Result |
| --- | --- | --- | --- |
| docs/graphics/lighting.md | haptic-lights, light-loop, cel-render-mode, render-scalability specs; scene-lighting and haptic-lights units; starter | Pixels: Intensity table (28, 260, 1400 and 2800 give 0.307 to 0.317 against 0.291 for 1 at 1 m), zero at Range, spot cones, CEL fully lit within 60 degrees at 1.5, CEL fog. Unit: sun handover, fills. Reading: budgets 6/32/64/256, 32/16/4/4 capacity, icons, Environment Rotation | L1, L4 (probable), L5; rest checked holds |
| docs/graphics/post-processing.md | spatial-effects, effects-compose, color-grading, color-pipeline, bloom-threshold, fsr-upscaling, anti-aliasing specs; scene-effects and render-settings units | Pixels: Exposure, Contrast, tone curves, White Balance and Tint at their ends, Vignette Weight and Color in both pipelines and CEL, Bloom Weight, Kernel, Scale and Threshold; Display Space ignores Exposure and Contrast. Reading: quality table, defaults, session over Scene over project | L3, LD3, LD4, LD5, LD6. Not reached: occlusion and reflection fields one by one, Sharpness, LUT. Inconclusive: Bloom Scale 0.05 showed no glow, but the test view is only 96 pixels wide |
| docs/graphics/sky-and-fog.md | horizon-haze, skybox-environment, spatial-effects specs; atmosphere-sky, fog-volumes and volumetric-lights units | Pixels: Fog Height and Falloff against the formula, Volumetric Distance, Intensity 0 to 2, Anisotropy both ways, light colour, Range, off, no scene-wide fog at Medium, volumes at all four levels, eight-volume limit. Unit: hidden sky, resolution scale | L1, L2, LD1, LD2, LD8; rest checked holds. Linear and Exponential distance fog: reading only |
| docs/graphics/shadows.md | many specs and units | Nothing | Not reached (light touch asked) |
| docs/components/light.md | light-property rows, light-writes, scene-illumination units | Pixels: colour, intensity, range, cones including Inner above Outer, disabling. Reading: Inspector, runtime and render paths for each property | Holds |
| docs/components/area-rect-light.md | area-light-authoring and haptic-lights specs; area-rect-light unit | Pixels: orthographic wall reads 0. Reading: ranges, +Z side, texture path, hidden actors | L4 (probable). Size, scale and side in pixels: not established, since every reading was 0 |
| docs/components/hemispheric-fill-light.md | scene-illumination unit, haptic-lights spec | Pixels: colour above and below, two fills, toggling, no fog light. Unit: Play order | L5, LD9, LD10 |
| docs/components/light-2d.md | surface-lighting spec; lights-2d and shadows-2d units; starter | Pixels: falloff, Inner Radius, cones 90, 270 and 360, Global lights adding, disabled. Reading: 16-light and 8-shadow limits, casters, hidden actors, script writes | Holds, but LD10. Sorting layers and shadows in pixels: not reached |
| docs/components/fog-volume.md | spatial-effects spec, fog-volumes unit, starter | Pixels: extinction against the formula, point-light and sun scattering close to the model, Edge Falloff 0, 0.5 and 1, very thin and dense | L2, LD7 |
| docs/components/skybox.md | skybox and atmosphere-sky units; skybox-environment, horizon-haze specs | Unit: hidden Atmosphere in editor and Play. Reading: defaults, ranges, sun choice | L1 |
| docs/components/post-processing-panel.md | scene-layer-post-process-panel spec, post-process-panels unit | Page read only | Not reached |
| docs/assets/skybox-creator.md | skybox-creator spec and unit | Page read only | Not reached |
| Class nodes: Set/Get Light Color, Intensity, Enabled; Is Light Enabled | light-writes unit | Reading: targets, finite and negative values, Get values | Holds |
| Class node: Set Post-Processing Quality | scalability units | Reading: structure fields | Node page holds; LD1 on the guide page |
| Class nodes: Set Rendering Effects, Vignette Color, Environment Lighting, Lighting Quality, CEL Shading, CEL Outlines, Anti-Aliasing | scalability units, render-scalability spec | Reading: structure fields and merge order | No fault found. Not executed in a running game |

## Render Targets, Mirrors, Portals, Decals, Reflection Probes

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

## Landscape, Foliage, Water, Pixel Art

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

