import { ANTI_ALIASING_METHODS, GPU_DEBUG_EFFECTS, GPU_DEBUG_PARTS, POST_PROCESSING_DETAIL_FIELDS, POST_PROCESSING_EFFECT_FIELDS, QUALITY_GROUPS, QUALITY_LEVELS, SHADOW_DEBUG_PARTS, WATER_DEBUG_PARTS, WATER_QUALITY_FIELDS, WATER_STYLE_IDS, type GpuDebugPart, type QualityGroup, type ShadowDebugPart, type WaterDebugPart, WORLD_DEBUG_PARTS, type WorldDebugPart } from "@haptic/core";
import { fail, ok } from "./parser";
import type {
  CommandParameter,
  ConsoleCommandHost,
  RegisteredCommand,
} from "./types";

/** Upper bound the runtime applies to time dilation. */
export const MAX_TIME_DILATION = 8;

const FLAG: CommandParameter = {
  name: "enabled",
  type: "bool",
  optional: true,
  defaultValue: true,
};

export const CORE_COMMAND_NAMES = [
  "changescene",
  "quality",
  ...QUALITY_GROUPS.map((group) => `quality ${group}`),
  "antialiasing method",
  "framecap",
  "volume",
  "quit",
  "help",
] as const;

export const DEBUG_COMMAND_NAMES = [
  "showfps",
  "lightsdebug",
  "showocclusion",
  "freezeocclusion",
  "stat unit",
  "stat memory",
  "stat draws",
  "stat threads",
  "showcollision",
  "debugphysics",
  "showbounds",
  "actorboundingbox",
  "wireframe",
  "postprocessing",
  "rendertargets",
  "waterdebug",
  "waterstyle",
  "worlddebug",
  "gpudebug",
  "shadowdebug",
  "discardsamples",
  "holdframes",
  "allocations",
  "collections",
  "scenelayers",
  "fsrdebug",
  "layerdebug",
  "renderreset",
  "gpubusy",
  "gpuprobe",
  "gpuload",
  "framephase",
  "framepacing",
  "framesinflight",
  "preservebuffer",
  "pause",
  "resume",
  "unpause",
  "step",
  "slomo",
  "gc",
  "gc stats",
  "dumplog",
  "snapshot start",
  "snapshot stop",
  "freecam",
  "shownav",
  "shownavdebug",
  "showpathfinding",
  "shownavagent",
  "behaviourtreedebug",
  "showaudiodebug",
  "dumpactors",
  "inspect",
  "possess",
  "destroyactor",
] as const;

export function isReservedConsoleCommandName(name: string): boolean {
  return RESERVED_COMMAND_NAMES.has(name.trim().toLowerCase());
}

/**
 * Commands the editor runs itself against its Profiler, never the game: reserved so a user command
 * cannot take their names.
 */
export const EDITOR_COMMAND_NAMES = ["profile start", "profile stop", "capture frame"] as const;

const RESERVED_COMMAND_NAMES = new Set<string>([
  ...CORE_COMMAND_NAMES,
  ...DEBUG_COMMAND_NAMES,
  ...EDITOR_COMMAND_NAMES,
]);

function flagCommand(
  name: (typeof DEBUG_COMMAND_NAMES)[number],
  apply: (host: ConsoleCommandHost, enabled: boolean) => void,
  description: string,
): RegisteredCommand {
  return {
    name,
    tier: "debug",
    category: "engine",
    description,
    parameters: [FLAG],
    run(args, host) {
      const enabled = Boolean(args.enabled);
      apply(host, enabled);
      return ok(`${name} ${enabled ? "on" : "off"}`);
    },
  };
}

function statCommand(
  name: "stat unit" | "stat memory" | "stat draws" | "stat threads",
  stat: string,
  description: string,
): RegisteredCommand {
  return {
    name,
    tier: "debug",
    category: "engine",
    description,
    parameters: [FLAG],
    run(args, host) {
      const enabled = Boolean(args.enabled);
      host.setStat?.(stat, enabled);
      return ok(`${name} ${enabled ? "on" : "off"}`);
    },
  };
}

export function builtinCommands(): RegisteredCommand[] {
  return [
    {
      name: "changescene",
      tier: "core",
      category: "engine",
      description: "Load a scene by asset guid",
      parameters: [{ name: "scene", type: "string", complete: "scenes" }],
      run(args, host) {
        const scene = String(args.scene);
        if (host.changeScene(scene) === false) {
          return fail(`unknown scene: ${scene}`);
        }
        return ok(`changed scene to ${scene}`);
      },
    },
    ...([undefined, ...QUALITY_GROUPS] as (QualityGroup | undefined)[]).map((group): RegisteredCommand => ({
      name: group ? `quality ${group}` : "quality", tier: "core", category: "engine",
      description: "Query, set or reset rendering scalability",
      parameters: [
        { name: "choice", type: "enum", optional: true, enumValues: [...QUALITY_LEVELS, "reset", ...(group === "shadows" ? ["budget", "distance", "enabled", "screen", "filter", "reflections"] : group === "lighting" ? ["budget", "emissive"] : group === "resolution" ? ["scale", "pixelArtSamples"] : group === "materials" ? ["qualitySwitch"] : group === "geometry" ? ["lod", "distance", "occlusion", "mirrors"] : group === "water" ? WATER_QUALITY_FIELDS : group === "postprocessing" ? [...POST_PROCESSING_EFFECT_FIELDS, ...POST_PROCESSING_DETAIL_FIELDS, "antialiasing"] : [])] },
        { name: "value", type: "string", optional: true },
      ],
      run: (args, host) => host.quality(group, args.choice as string | undefined, args.value as string | undefined),
    })),
    {
      name: "antialiasing method", tier: "core", category: "engine",
      description: "Query, set or reset the session's Anti-Aliasing Method over the project's",
      parameters: [{ name: "method", type: "enum", optional: true, enumValues: [...ANTI_ALIASING_METHODS, "reset"] }],
      run: (args, host) => host.antiAliasingMethod(args.method as string | undefined),
    },
    flagCommand("lightsdebug", (host, enabled) => host.setLightsDebug?.(enabled), "Show light illumination and shadow allocation diagnostics"),
    flagCommand("showocclusion", (host, enabled) => host.setShowOcclusion?.(enabled),
      "Show the occlusion culling buffer and how many meshes it culls (needs Occlusion Culling on)"),
    flagCommand("freezeocclusion", (host, enabled) => host.setFreezeOcclusion?.(enabled),
      "Keep culling against the occlusion of the current view while the camera moves"),
    {
      name: "framecap",
      tier: "core",
      category: "engine",
      description: "Show or set the frame cap (0 follows the display's refresh rate; reset returns to the project's Play Frame Cap)",
      parameters: [{ name: "fps", type: "int", optional: true, keywords: ["reset"] }],
      run(args, host) {
        // 0 is the display's refresh rate; the number stays first so scripts can read it back.
        const show = (fps: number) => {
          const notes = [...(fps > 0 ? [] : ["display refresh rate"]), ...(host.isFrameCapAutomatic?.() ? ["Automatic"] : [])];
          return `framecap ${fps}${notes.length ? ` (${notes.join(", ")})` : ""}`;
        };
        if (args.fps === undefined) {
          return ok(show(host.getFrameCap?.() ?? 0));
        }
        if (args.fps === "reset") {
          if (!host.resetFrameCap) return fail("framecap reset is unavailable here");
          host.resetFrameCap();
          return ok(show(host.getFrameCap?.() ?? 0));
        }
        const fps = Number(args.fps);
        host.setFrameCap(fps);
        return ok(show(host.getFrameCap?.() ?? fps));
      },
    },
    {
      name: "volume",
      tier: "core",
      category: "engine",
      description: "Set master volume (reset returns to the Audio Mixer's)",
      parameters: [{ name: "volume", type: "float", optional: true, keywords: ["reset"] }],
      run(args, host) {
        // The number stays first so scripts can read it back; with none set the Audio Mixer's own applies.
        const show = (volume: number | null | undefined) => volume === null || volume === undefined ? "volume follows the Audio Mixer" : `volume ${volume}`;
        if (args.volume === undefined) {
          return ok(show(host.getVolume?.()));
        }
        if (args.volume === "reset") {
          host.setVolume(null);
          return ok(show(null));
        }
        const volume = Number(args.volume);
        if (!(volume >= 0 && volume <= 1)) {
          return fail("volume must be between 0 and 1");
        }
        host.setVolume(volume);
        return ok(`volume ${volume}`);
      },
    },
    {
      name: "quit",
      tier: "core",
      category: "engine",
      description: "Stop the session",
      parameters: [],
      run(_args, host) {
        host.quit();
        return ok("quit");
      },
    },
    flagCommand("showfps", (host, enabled) => host.setShowFps?.(enabled), "Show or hide Stats: the frame rate and frame time"),
    statCommand("stat unit", "unit", "Show Timing in Stats: each part of a tick, frames and physics steps"),
    statCommand("stat memory", "memory", "Show Memory in Stats: textures, geometry, heap and app"),
    statCommand("stat draws", "draws", "Show Rendering in Stats: draw calls, meshes and render times"),
    statCommand("stat threads", "threads", "Show Threads in Stats: Worker messages, actors and ticks"),
    flagCommand("showcollision", (host, enabled) =>
      host.setShowCollision?.(enabled), "Show live physics collider shapes"),
    flagCommand("debugphysics", (host, enabled) =>
      host.setShowCollision?.(enabled), "Show live physics collider shapes (alias of showcollision)"),
    flagCommand("showbounds", (host, enabled) => host.setShowBounds?.(enabled), "Show the bounding box of each mesh"),
    flagCommand("actorboundingbox", (host, enabled) =>
      host.setShowBounds?.(enabled), "Show the bounding box of each mesh (alias of showbounds)"),
    flagCommand("wireframe", (host, enabled) => host.setWireframe?.(enabled), "Draw meshes as wireframes"),
    flagCommand("postprocessing", (host, enabled) => host.setPostProcessing?.(enabled),
      "Turn the Play view's post-processing on or off as a whole, to measure its cost"),
    flagCommand("rendertargets", (host, enabled) => host.setRenderTargetCaptures?.(enabled),
      "Suspend or resume every-frame Render Target Captures, to measure their cost; manual captures still draw"),
    {
      name: "waterdebug",
      tier: "debug",
      category: "engine",
      description: "Switch one part of water off or back on, to measure what it costs: every surface (water), its depth pre-pass, lighting, received shadows, per-pixel waves or foam",
      parameters: [{ name: "part", type: "enum", enumValues: [...WATER_DEBUG_PARTS] }, FLAG],
      run(args, host) {
        const part = args.part as WaterDebugPart, enabled = Boolean(args.enabled);
        if (!host.setWaterDebug) return fail("waterdebug is unavailable here");
        host.setWaterDebug(part, enabled);
        return ok(`waterdebug ${part} ${enabled ? "on" : "off"}`);
      },
    },
    {
      name: "waterstyle",
      tier: "debug",
      category: "engine",
      description: "Show the water with another Water Style for this session, or reset to the Scene's and the project's",
      parameters: [{ name: "style", type: "enum", optional: true, enumValues: [...WATER_STYLE_IDS, "reset"] }],
      run: (args, host) => host.waterStyle?.(args.style as string | undefined) ?? fail("waterstyle is unavailable here"),
    },
    {
      name: "worlddebug",
      tier: "debug",
      category: "engine",
      description: "Switch one share of the world's drawing off or back on, to size it: every world mesh of the view's passes (world), lighting (lit surfaces draw their base colour), shadow lookups (shadowtaps; maps still drawn, every lookup lit), point, spot and rect lights (locallights), all shading (every surface one constant colour); or, the picture unchanged, the geometry pass the screen-space effects read drawn once (geometryonce; off, it is drawn a second time first into targets nothing reads) or its second pass's fragments (geometryoncescissor; off, the second pass runs under a 1x1 scissor), or, the picture unchanged, Play world sprites drawn in thin-instanced batches (spritebatching; off, every sprite draws as a quad of its own), or the second draw that puts a see-through Sprite under the opaque ones over it at its Z-Order (spriteorder; off, it shows over them)",
      parameters: [{ name: "part", type: "enum", enumValues: [...WORLD_DEBUG_PARTS] }, FLAG],
      run(args, host) {
        const part = args.part as WorldDebugPart, enabled = Boolean(args.enabled);
        if (!host.setWorldDebug) return fail("worlddebug is unavailable here");
        host.setWorldDebug(part, enabled);
        return ok(`worlddebug ${part} ${enabled ? "on" : "off"}`);
      },
    },
    {
      name: "gpudebug",
      tier: "debug",
      category: "engine",
      description: "Draw with one of the frame's GPU savings (on, the default) or the longer way it replaced (off), to measure what it saves or costs on this device: the spatial geometry pass started from the scene's depth and its reflections planned only for Materials that show one (leangeometry; each alone: geometryseed, reflectiongate), the screen-space effects applied in the Display Color pass (mergedcompose), that pass's 8-bit target (bytedisplay), bloom's packed targets (packedbloom) and its fogged source (foggedbloom), the depth resolved again after blended surfaces (blendeddepth; off, occlusion and fog miss them), Mirror passes cut to what shows (mirrorscissor), Mirror, planar water and Fast capture depth discarded (targetdepth), the levels of detail of pooled primitives, light meshes and foliage (sharedlevels), and the WebGL calls left out because they change nothing: state the context already holds (glstate), matrices and vector arrays a program already holds (uniformvalues), and the vertex arrays of a mesh whose vertices change (vertexarrays)",
      parameters: [{ name: "part", type: "enum", enumValues: [...GPU_DEBUG_PARTS] }, FLAG],
      run(args, host) {
        const part = args.part as GpuDebugPart, enabled = Boolean(args.enabled);
        if (!host.setGpuDebug) return fail("gpudebug is unavailable here");
        host.setGpuDebug(part, enabled);
        return ok(enabled ? `gpudebug ${part} on: the default` : `gpudebug ${part} off: ${GPU_DEBUG_EFFECTS[part]}`);
      },
    },
    {
      name: "shadowdebug",
      tier: "debug",
      category: "engine",
      description: "Switch one part of shadow drawing off or back on, to measure what it costs: the casters drawn into every map layer (casters), the map passes themselves (passes), the sun's map passes alone (sunpasses), the spot and point lights' alone (localpasses), the atlas sized to its tiles (atlasfit; off, it is one size larger with the same tiles), every tile at its full size (fulltiles; off, every map is drawn at half its edge in the same atlas), the sun cascades' depth clamp, in the rasteriser where the GPU can and else per pixel (depthclamp; off, casters are clamped in the vertex stage instead), the sun's far cascades drawn every frame (farcascades; off, they draw in every second frame), the parts of the atlas a phone, tablet or Apple GPU draws whole where only something in them moved (wholepages; off, only what moved is drawn, as other GPUs do), or the next cascade left out of a pixel its own cascade finds wholly lit or shadowed where that cascade's edges cannot soften as far as the next one's (cappedskip; off to begin with, so the next is read there too)",
      parameters: [{ name: "part", type: "enum", enumValues: [...SHADOW_DEBUG_PARTS] }, FLAG],
      run(args, host) {
        const part = args.part as ShadowDebugPart, enabled = Boolean(args.enabled);
        if (!host.setShadowDebug) return fail("shadowdebug is unavailable here");
        host.setShadowDebug(part, enabled);
        return ok(`shadowdebug ${part} ${enabled ? "on" : "off"}`);
      },
    },
    flagCommand("discardsamples", (host, enabled) => host.setDiscardSamples?.(enabled),
      "Discard multisampled colour and depth samples after a frame's last resolve of them (on, the default), or keep them (off), to compare the picture and the cost of storing them"),
    flagCommand("holdframes", (host, enabled) => host.setHoldFrames?.(enabled),
      "Keep a frame that repeats the last one from the GPU (on), or submit every frame (off), to tell whether a picture that looks stale comes from it"),
    flagCommand("allocations", (host, enabled) => host.setAllocationAccount?.(enabled),
      "Count the memory the page and the game worker allocate in buffers, messages and uploads, by the code that allocates it, and log both tables every 15 s (on), or stop counting (off). Slows the game while on"),
    {
      name: "collections",
      tier: "debug",
      category: "engine",
      description: "Count the garbage collections of the page and the game worker, and which of them were full, for a Soak's rows (on), or stop counting (off). nudge makes and drops large empty buffers in the page until the browser has run a full collection, to try whether it goes on collecting by itself afterwards",
      parameters: [{ name: "action", type: "enum", enumValues: ["on", "off", "nudge"] }],
      run(args, host) {
        const action = args.action as "on" | "off" | "nudge";
        if (action === "nudge") host.nudgeCollections?.();
        else host.setCollectionCount?.(action === "on");
        return ok(`collections ${action}`);
      },
    },
    flagCommand("scenelayers", (host, enabled) => host.setSceneLayers?.(enabled),
      "Composite Play's Scene Layers (on) or hide them all (off), so the frame is drawn at the world's resolution alone, to measure what the layers and the device-resolution output cost"),
    {
      name: "fsrdebug",
      tier: "debug",
      category: "engine",
      description: "Where Play's upscale ends: at the view's own size with one copy filling the output (output view, the default) or at the output (output device: under Scene Layers the device's resolution), to measure what upscaling and sharpening at the device's resolution would cost",
      parameters: [{ name: "part", type: "enum", enumValues: ["output"] }, { name: "value", type: "enum", enumValues: ["device", "view"] }],
      run(args, host) {
        const output = args.value as "device" | "view";
        if (!host.setFsrOutput) return fail("fsrdebug is unavailable here");
        host.setFsrOutput(output);
        return ok(`fsrdebug output ${output}`);
      },
    },
    {
      name: "layerdebug",
      tier: "debug",
      category: "engine",
      description: "Clear depth and stencil before each Scene Layer drawn over the world (clears on, the default) or leave them (clears off), to measure what the clears cost, where a layer whose meshes use depth may then draw differently; or leave out only the clears the backbuffer already holds, the world's own clear taking the first layer's (skipclears on, the default), or clear before every layer (skipclears off), which draws the same picture; or have one draw of a layer read a single texture (mixtextures off, the default) or up to four (mixtextures on), to measure what sharing draws across images saves and costs, with the same picture",
      parameters: [{ name: "part", type: "enum", enumValues: ["clears", "skipclears", "mixtextures"] }, FLAG],
      run(args, host) {
        const enabled = Boolean(args.enabled);
        const part = args.part as "clears" | "skipclears" | "mixtextures";
        if (!host.setLayerDebug) return fail("layerdebug is unavailable here");
        host.setLayerDebug(part, enabled);
        return ok(`layerdebug ${part} ${enabled ? "on" : "off"}`);
      },
    },
    {
      name: "renderreset",
      tier: "debug",
      category: "engine",
      description: "Reset one part of the Play view's rendering with no setting changed, to see whether frame pacing follows it: rebuild its frame graph (graph), reallocate its shadow maps (shadows), or render nothing for 3 s (idle)",
      parameters: [{ name: "what", type: "enum", enumValues: ["graph", "shadows", "idle"] }],
      run(args, host) {
        const what = args.what as "graph" | "shadows" | "idle";
        if (!host.resetRendering) return fail("renderreset is unavailable here");
        host.resetRendering(what);
        return ok(`renderreset ${what}`);
      },
    },
    flagCommand("gpubusy", (host, enabled) => host.setGpuBusyProbe?.(enabled),
      "Start (on, restarting) or stop measuring GPU-busy time per frame with fences, independently of display pacing"),
    {
      name: "gpuprobe",
      tier: "debug",
      category: "engine",
      description: "Probe what the GPU is given each frame: record every frame's passes, clears, blits and shadow map draws (on, restarting), stop and take the recorder off (off), render a few frames one at a time with a fence after each stage and then a fixed synthetic load (serial), time each stage and pass on the GPU with timer queries over the next frames (timers), or fence a burst of frames submitted without waiting and report the time between their completions (burst)",
      parameters: [{ name: "action", type: "enum", enumValues: ["on", "off", "serial", "timers", "burst"] }],
      run(args, host) {
        const action = args.action as "on" | "off" | "serial" | "timers" | "burst";
        if (!host.setGpuProbe) return fail("gpuprobe is unavailable here");
        host.setGpuProbe(action);
        return ok(`gpuprobe ${action}`);
      },
    },
    {
      name: "gpuload",
      tier: "debug",
      category: "engine",
      description: "Give the GPU a fixed amount of extra arithmetic in every drawn frame, which reads nothing of the scene, to see how the device holds a sustained load whatever the scene draws (0 to 64 units, 0 stops; a unit is about 3 ms on an A16 iPad at full speed)",
      parameters: [{ name: "units", type: "int", optional: true }],
      run(args, host) {
        if (args.units === undefined) return host.getGpuLoad ? ok(`gpuload ${host.getGpuLoad()}`) : fail("gpuload is unavailable here");
        const units = args.units as number;
        if (units < 0 || units > 64) return fail("gpuload takes 0 to 64 units");
        if (!host.setGpuLoad) return fail("gpuload is unavailable here");
        host.setGpuLoad(units);
        return ok(`gpuload ${units}`);
      },
    },
    {
      name: "framephase",
      tier: "debug",
      category: "engine",
      description: "When Play draws each frame: once the browser has updated the page (afterupdate, the default), so the GPU goes from one frame to the next without a gap, or in the browser's animation frame (animationframe), which shows it a display refresh sooner; default returns to Play's own, and without a value it says which one is on",
      parameters: [{ name: "phase", type: "enum", enumValues: ["afterupdate", "animationframe", "default"], optional: true }],
      run(args, host) {
        if (!host.setFramePhase || !host.getFramePhase) return fail("framephase is unavailable here");
        if (args.phase !== undefined)
          host.setFramePhase(args.phase === "default" ? null : args.phase === "afterupdate" ? "afterUpdate" : "animationFrame");
        return ok(`framephase ${host.getFramePhase().toLowerCase()}`);
      },
    },
    {
      name: "framepacing",
      tier: "debug",
      category: "engine",
      description: "How Play waits for its next frame when the frame cap is half the display's refresh rate or less: on a timer, asking the browser for one animation frame just before it (timer, the default), or by asking for every animation frame and sitting out those in between (everyframe); default returns to Play's own, and without a value it says which one is on",
      parameters: [{ name: "pacing", type: "enum", enumValues: ["timer", "everyframe", "default"], optional: true }],
      run(args, host) {
        if (!host.setFramePacing || !host.getFramePacing) return fail("framepacing is unavailable here");
        if (args.pacing !== undefined)
          host.setFramePacing(args.pacing === "default" ? null : args.pacing === "timer" ? "timer" : "everyFrame");
        return ok(`framepacing ${host.getFramePacing().toLowerCase()}`);
      },
    },
    {
      name: "framesinflight",
      tier: "debug",
      category: "engine",
      description: "How many rendered frames the Engine may queue on the GPU before it skips a render (2 by default; off lifts the limit)",
      parameters: [{ name: "mode", type: "enum", enumValues: ["off", "2", "3"], optional: true }],
      run(args, host) {
        if (args.mode === undefined) return host.getFramesInFlight ? ok(`framesinflight ${host.getFramesInFlight()}`) : fail("framesinflight is unavailable here");
        const mode = args.mode === "off" ? "off" : args.mode === "3" ? 3 : 2;
        if (!host.setFramesInFlight) return fail("framesinflight is unavailable here");
        host.setFramesInFlight(mode);
        return ok(`framesinflight ${mode}`);
      },
    },
    flagCommand("preservebuffer", (host, enabled) => host.setPreserveDrawingBuffer?.(enabled),
      "Keep (on, the default) or drop the Engine's drawing buffer between presentations; applies after reloading the editor"),
    flagCommand(
      "freecam",
      (host, enabled) => host.setFreeCam?.(enabled),
      "Detached fly camera; pointer/WASD stolen, gamepad still forwards; overlay Play shows a fly stick; simulation keeps running",
    ),
    flagCommand("shownav", (host, enabled) => host.setShowNav?.(enabled), "Show the baked navigation mesh and blockers"),
    flagCommand("shownavdebug", (host, enabled) => host.setShowNav?.(enabled), "Show the navigation mesh (alias of shownav)"),
    flagCommand("showpathfinding", (host, enabled) => host.setShowPathfinding?.(enabled), "Show active navigation paths, corners and destinations"),
    flagCommand("shownavagent", (host, enabled) => host.setShowNavAgent?.(enabled), "Show navigation agent bounds, paths, names and live state"),
    flagCommand("behaviourtreedebug", (host, enabled) => host.setBehaviourTreeDebug?.(enabled), "Inspect live behaviour tree logic, node states and blackboards"),
    flagCommand("showaudiodebug", (host, enabled) =>
      host.setShowAudioDebug?.(enabled), "List the playing sounds with their volume, pitch and distance"),
    {
      name: "dumpactors",
      tier: "debug",
      category: "engine",
      description: "Print spawned actors",
      parameters: [],
      run(_args, host) {
        return ok(host.dumpActors?.() ?? "");
      },
    },
    {
      name: "inspect",
      tier: "debug",
      category: "engine",
      description: "Print inspect snapshot for an actor",
      parameters: [
        {
          name: "query",
          type: "string",
          optional: true,
          complete: "actors",
        },
      ],
      run(args, host) {
        const query =
          typeof args.query === "string" ? args.query : "";
        return host.inspectActor?.(query) ?? fail("actor inspection is unavailable");
      },
    },
    {
      name: "possess",
      tier: "debug",
      category: "engine",
      description: "Switch to a live camera actor by GUID or unique exact name",
      parameters: [{ name: "query", type: "string", complete: "actors" }],
      run(args, host) {
        return host.possessActorCamera?.(String(args.query)) ?? fail("camera possession is unavailable");
      },
    },
    {
      name: "destroyactor",
      tier: "debug",
      category: "engine",
      description: "Destroy a live actor by GUID or unique exact name",
      parameters: [{ name: "query", type: "string", complete: "actors" }],
      run(args, host) {
        return host.destroyActor?.(String(args.query)) ?? fail("actor destruction is unavailable");
      },
    },
    {
      name: "pause",
      tier: "debug",
      category: "engine",
      description: "Pause simulation",
      parameters: [],
      run(_args, host) {
        host.pause?.();
        return ok("paused");
      },
    },
    {
      name: "resume",
      tier: "debug",
      category: "engine",
      description: "Resume simulation",
      parameters: [],
      run(_args, host) {
        host.resume?.();
        return ok("resumed");
      },
    },
    {
      name: "unpause",
      tier: "debug",
      category: "engine",
      description: "Resume simulation",
      parameters: [],
      run(_args, host) {
        host.resume?.();
        return ok("resumed");
      },
    },
    {
      name: "step",
      tier: "debug",
      category: "engine",
      description: "Step one tick and stay paused",
      parameters: [],
      run(_args, host) {
        host.step?.();
        return ok("step");
      },
    },
    {
      name: "slomo",
      tier: "debug",
      category: "engine",
      description: "Set time dilation",
      parameters: [{ name: "rate", type: "float", optional: true }],
      run(args, host) {
        if (args.rate === undefined) {
          return ok(`slomo ${host.getTimeDilation?.() ?? 1}`);
        }
        const rate = Number(args.rate);
        // 0 freezes simulated time on purpose (frame-exact captures); a
        // negative rate is not a direction time can run.
        if (!(rate >= 0 && rate <= MAX_TIME_DILATION)) {
          return fail(`slomo rate must be between 0 and ${MAX_TIME_DILATION}`);
        }
        host.setTimeDilation?.(rate);
        return ok(`slomo ${host.getTimeDilation?.() ?? rate}`);
      },
    },
    {
      name: "gc",
      tier: "debug",
      category: "engine",
      description: "Collect unreferenced Create Object objects at the end of this tick",
      parameters: [],
      run(_args, host) {
        if (!host.collectGarbage) return fail("gc is not available in this session");
        host.collectGarbage();
        return ok("gc requested for the end of this tick");
      },
    },
    {
      name: "gc stats",
      tier: "debug",
      category: "engine",
      description: "Print the collectable object count and the last collection pass",
      parameters: [],
      run(_args, host) {
        if (!host.garbageStats) return fail("gc is not available in this session");
        return ok(host.garbageStats());
      },
    },
    {
      name: "dumplog",
      tier: "debug",
      category: "engine",
      description: "Dump the log ring",
      parameters: [],
      run(_args, host) {
        return ok(host.dumpLog?.() || "(log is empty)");
      },
    },
    {
      name: "snapshot start",
      tier: "debug",
      category: "engine",
      description: "Start the debug snapshot recorder",
      parameters: [],
      run(_args, host) {
        return host.startSnapshot?.() ?? ok("snapshot recording");
      },
    },
    {
      name: "snapshot stop",
      tier: "debug",
      category: "engine",
      description: "Stop the debug snapshot recorder",
      parameters: [],
      run(_args, host) {
        return host.stopSnapshot?.() ?? ok("snapshot stopped");
      },
    },
  ];
}

function formatParam(param: CommandParameter): string {
  const type =
    param.type === "enum" && param.enumValues
      ? `enum (${param.enumValues.join(", ")})`
      : param.type;
  const optional =
    param.optional || param.defaultValue !== undefined ? ", optional" : "";
  return `  ${param.name}: ${type}${optional}`;
}

function formatCommandHelp(command: RegisteredCommand): string {
  const header = `${command.name} — ${command.description}`;
  if (command.parameters.length === 0) return header;
  return [header, ...command.parameters.map(formatParam)].join("\n");
}

function formatCommandList(
  commands: readonly RegisteredCommand[],
): string {
  const groups = new Map<string, RegisteredCommand[]>();
  for (const command of commands) {
    const category = command.category?.trim() || "engine";
    const list = groups.get(category) ?? [];
    list.push(command);
    groups.set(category, list);
  }
  const keys = [...groups.keys()].sort((a, b) => {
    if (a === "engine") return -1;
    if (b === "engine") return 1;
    return a.localeCompare(b);
  });
  const lines: string[] = [];
  for (const key of keys) {
    lines.push(`${key}:`);
    const rows = groups.get(key) ?? [];
    rows.sort((a, b) => a.name.localeCompare(b.name));
    for (const command of rows) {
      lines.push(`  ${command.name} — ${command.description}`);
    }
  }
  return lines.join("\n");
}

export function createHelpCommand(
  list: () => readonly RegisteredCommand[],
  stripped: ReadonlySet<string>,
): RegisteredCommand {
  return {
    name: "help",
    tier: "core",
    category: "engine",
    description: "List commands or show usage for one name",
    parameters: [
      {
        name: "name",
        type: "string",
        optional: true,
        complete: "commands",
        rest: true,
      },
    ],
    run(args) {
      const query = typeof args.name === "string" ? args.name.trim() : "";
      if (!query) {
        return ok(formatCommandList(list()));
      }
      const key = query.toLowerCase();
      if (stripped.has(key)) {
        return {
          success: false,
          output: `debug command '${key}' is not available in this build`,
        };
      }
      const command = list().find((entry) => entry.name.toLowerCase() === key);
      if (!command) {
        return {
          success: false,
          output: `unknown command: ${query}`,
        };
      }
      return ok(formatCommandHelp(command));
    },
  };
}
