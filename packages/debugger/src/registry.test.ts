import { RenderingQualitySession } from "@haptic/core";
import { describe, expect, it } from "vitest";
import {
  createCommandRegistry,
  type ConsoleCommandHost,
} from "./registry";
import { createUserCommand } from "./user-commands";

function recordingHost(): ConsoleCommandHost & { calls: string[] } {
  const calls: string[] = [];
  let dilation = 1;
  const quality = new RenderingQualitySession();
  return {
    calls,
    changeScene: (scene) => {
      calls.push(`changeScene:${scene}`);
    },
    quality: (group, choice, value) => {
      if (choice) calls.push(`quality:${group ?? "all"}:${choice}${value ? `:${value}` : ""}`);
      return quality.execute(group, choice, value);
    },
    antiAliasingMethod: (method) => {
      calls.push(`antialiasing:${method ?? "query"}`);
      return { success: true, output: `antialiasing method ${method ?? "msaa"}` };
    },
    setFrameCap: (fps) => {
      calls.push(`framecap:${fps}`);
    },
    setVolume: (volume) => {
      calls.push(`volume:${volume}`);
    },
    getVolume: () => 1,
    getFrameCap: () => 60,
    quit: () => {
      calls.push("quit");
    },
    setShowFps: (enabled) => {
      calls.push(`showfps:${enabled}`);
    },
    setStat: (name, enabled) => {
      calls.push(`stat:${name}:${enabled}`);
    },
    setShowCollision: (enabled) => {
      calls.push(`showcollision:${enabled}`);
    },
    setShowBounds: (enabled) => {
      calls.push(`showbounds:${enabled}`);
    },
    setWireframe: (enabled) => {
      calls.push(`wireframe:${enabled}`);
    },
    setFreeCam: (enabled) => {
      calls.push(`freecam:${enabled}`);
    },
    setShowNav: (enabled) => {
      calls.push(`shownav:${enabled}`);
    },
    setShowAudioDebug: (enabled) => {
      calls.push(`showaudiodebug:${enabled}`);
    },
    dumpActors: () => "actor-dump",
    inspectActor: (query) => query ? { success: true, output: `inspect:${query}` } : { success: false, output: "inspect:(no name)" },
    pause: () => {
      calls.push("pause");
    },
    resume: () => {
      calls.push("resume");
    },
    step: () => {
      calls.push("step");
    },
    setTimeDilation: (rate) => {
      dilation = rate;
      calls.push(`slomo:${rate}`);
    },
    getTimeDilation: () => dilation,
    dumpLog: () => "log-tail",
    startSnapshot: () => {
      calls.push("snapshot:start");
    },
    stopSnapshot: () => {
      calls.push("snapshot:stop");
    },
  };
}

describe("createCommandRegistry", () => {
  it("allows each stat overlay to be disabled again", () => {
    const host = recordingHost();
    const registry = createCommandRegistry({ includeDebug: true });
    for (const name of ["unit", "memory", "draws", "threads"]) {
      expect(registry.execute(`stat ${name} off`, host)).toEqual({ success: true, output: `stat ${name} off` });
    }
    expect(host.calls).toEqual(["stat:unit:false", "stat:memory:false", "stat:draws:false", "stat:threads:false"]);
  });
  it("runs the physics/navigation/AI flags and strips them from release registries", () => {
    const host = recordingHost();
    host.setShowPathfinding = (enabled) => host.calls.push(`path:${enabled}`);
    host.setShowNavAgent = (enabled) => host.calls.push(`agent:${enabled}`);
    host.setBehaviourTreeDebug = (enabled) => host.calls.push(`tree:${enabled}`);
    const debug = createCommandRegistry({ includeDebug: true });
    const release = createCommandRegistry({ includeDebug: false });
    for (const name of ["debugphysics", "shownavdebug", "showpathfinding", "shownavagent", "behaviourtreedebug"]) {
      expect(debug.execute(`${name} on`, host).success).toBe(true);
      expect(debug.execute(`${name} off`, host).success).toBe(true);
      expect(debug.execute(`${name} maybe`, host).success).toBe(false);
      expect(release.execute(`${name} on`, host).success).toBe(false);
    }
    expect(host.calls).toEqual([
      "showcollision:true", "showcollision:false", "shownav:true", "shownav:false",
      "path:true", "path:false", "agent:true", "agent:false", "tree:true", "tree:false",
    ]);
  });

  it("turns post-processing and every-frame captures off and on again, in debug registries only", () => {
    const host = recordingHost();
    host.setPostProcessing = (enabled) => host.calls.push(`post:${enabled}`);
    host.setRenderTargetCaptures = (enabled) => host.calls.push(`captures:${enabled}`);
    const debug = createCommandRegistry({ includeDebug: true });
    const release = createCommandRegistry({ includeDebug: false });
    expect(debug.execute("postprocessing off", host)).toEqual({ success: true, output: "postprocessing off" });
    expect(debug.execute("postprocessing on", host)).toEqual({ success: true, output: "postprocessing on" });
    expect(debug.execute("rendertargets off", host)).toEqual({ success: true, output: "rendertargets off" });
    expect(debug.execute("rendertargets on", host)).toEqual({ success: true, output: "rendertargets on" });
    expect(release.execute("postprocessing off", host).success).toBe(false);
    expect(release.execute("rendertargets off", host).success).toBe(false);
    expect(host.calls).toEqual(["post:false", "post:true", "captures:false", "captures:true"]);
  });

  it("switches each part of water off and on again, in debug registries only", () => {
    const host = recordingHost();
    host.setWaterDebug = (part, enabled) => host.calls.push(`${part}:${enabled}`);
    const debug = createCommandRegistry({ includeDebug: true });
    const release = createCommandRegistry({ includeDebug: false });
    for (const part of ["water", "prepass", "lighting", "shadows", "waves", "foam"]) {
      expect(debug.execute(`waterdebug ${part} off`, host)).toEqual({ success: true, output: `waterdebug ${part} off` });
      expect(debug.execute(`waterdebug ${part} on`, host)).toEqual({ success: true, output: `waterdebug ${part} on` });
    }
    expect(debug.execute("waterdebug sky off", host).success).toBe(false);
    expect(debug.execute("waterdebug foam maybe", host).success).toBe(false);
    expect(release.execute("waterdebug water off", host).success).toBe(false);
    expect(host.calls).toEqual(["water", "prepass", "lighting", "shadows", "waves", "foam"].flatMap((part) => [`${part}:false`, `${part}:true`]));
  });

  it("switches each share of the world's drawing off and on again, in debug registries only", () => {
    const host = recordingHost();
    host.setWorldDebug = (part, enabled) => host.calls.push(`${part}:${enabled}`);
    const debug = createCommandRegistry({ includeDebug: true });
    const release = createCommandRegistry({ includeDebug: false });
    const parts = ["world", "lighting", "shadowtaps", "locallights", "shading", "geometryonce", "geometryoncescissor"];
    for (const part of parts) {
      expect(debug.execute(`worlddebug ${part} off`, host)).toEqual({ success: true, output: `worlddebug ${part} off` });
      expect(debug.execute(`worlddebug ${part} on`, host)).toEqual({ success: true, output: `worlddebug ${part} on` });
    }
    expect(debug.execute("worlddebug sky off", host).success).toBe(false);
    expect(release.execute("worlddebug world off", host).success).toBe(false);
    expect(host.calls).toEqual(parts.flatMap((part) => [`${part}:false`, `${part}:true`]));
  });

  it("switches each of the frame's GPU savings off, saying what then draws, and on again, in debug registries only", () => {
    const host = recordingHost();
    host.setGpuDebug = (part, enabled) => host.calls.push(`${part}:${enabled}`);
    const debug = createCommandRegistry({ includeDebug: true });
    const release = createCommandRegistry({ includeDebug: false });
    const parts = ["leangeometry", "geometryseed", "reflectiongate", "mergedcompose", "bytedisplay", "packedbloom", "foggedbloom", "blendeddepth",
      "mirrorscissor", "targetdepth", "glstate", "uniformvalues", "vertexarrays", "sharedlevels"];
    for (const part of parts) {
      const off = debug.execute(`gpudebug ${part} off`, host);
      expect(off.success).toBe(true);
      expect(off.output).toMatch(new RegExp(`^gpudebug ${part} off: .{20,}`));
      expect(debug.execute(`gpudebug ${part} on`, host)).toEqual({ success: true, output: `gpudebug ${part} on: the default` });
    }
    expect(debug.execute("gpudebug sky off", host).success).toBe(false);
    expect(debug.execute("gpudebug packedbloom maybe", host).success).toBe(false);
    expect(release.execute("gpudebug packedbloom off", host).success).toBe(false);
    expect(host.calls).toEqual(parts.flatMap((part) => [`${part}:false`, `${part}:true`]));
  });

  it("switches each part of shadow drawing off and on again, in debug registries only", () => {
    const host = recordingHost();
    host.setShadowDebug = (part, enabled) => host.calls.push(`${part}:${enabled}`);
    const debug = createCommandRegistry({ includeDebug: true });
    const release = createCommandRegistry({ includeDebug: false });
    const parts = ["casters", "passes", "sunpasses", "localpasses", "atlasfit", "fulltiles", "depthclamp", "farcascades", "wholepages", "cappedskip"];
    for (const part of parts) {
      expect(debug.execute(`shadowdebug ${part} off`, host)).toEqual({ success: true, output: `shadowdebug ${part} off` });
      expect(debug.execute(`shadowdebug ${part} on`, host)).toEqual({ success: true, output: `shadowdebug ${part} on` });
    }
    expect(debug.execute("shadowdebug sun off", host).success).toBe(false);
    expect(debug.execute("shadowdebug casters maybe", host).success).toBe(false);
    expect(release.execute("shadowdebug casters off", host).success).toBe(false);
    expect(host.calls).toEqual(parts.flatMap((part) => [`${part}:false`, `${part}:true`]));
  });

  it("discards multisampled samples after their last resolve and keeps them again, in debug registries only", () => {
    const host = recordingHost();
    host.setDiscardSamples = (enabled) => host.calls.push(`discard:${enabled}`);
    const debug = createCommandRegistry({ includeDebug: true });
    const release = createCommandRegistry({ includeDebug: false });
    expect(debug.execute("discardsamples on", host)).toEqual({ success: true, output: "discardsamples on" });
    expect(debug.execute("discardsamples off", host)).toEqual({ success: true, output: "discardsamples off" });
    expect(debug.execute("discardsamples maybe", host).success).toBe(false);
    expect(release.execute("discardsamples on", host).success).toBe(false);
    expect(host.calls).toEqual(["discard:true", "discard:false"]);
  });

  it("starts and stops the collection count, in debug registries only", () => {
    const host = recordingHost();
    host.setCollectionCount = (enabled) => host.calls.push(`collections:${enabled}`);
    const debug = createCommandRegistry({ includeDebug: true });
    expect(debug.execute("collections on", host)).toEqual({ success: true, output: "collections on" });
    expect(debug.execute("collections off", host)).toEqual({ success: true, output: "collections off" });
    host.nudgeCollections = () => host.calls.push("nudge");
    expect(debug.execute("collections nudge", host)).toEqual({ success: true, output: "collections nudge" });
    expect(createCommandRegistry({ includeDebug: false }).execute("collections on", host).success).toBe(false);
    expect(host.calls).toEqual(["collections:true", "collections:false", "nudge"]);
  });

  it("starts and stops the allocation account, in debug registries only", () => {
    const host = recordingHost();
    host.setAllocationAccount = (enabled) => host.calls.push(`allocations:${enabled}`);
    const debug = createCommandRegistry({ includeDebug: true });
    expect(debug.execute("allocations on", host)).toEqual({ success: true, output: "allocations on" });
    expect(debug.execute("allocations off", host)).toEqual({ success: true, output: "allocations off" });
    expect(createCommandRegistry({ includeDebug: false }).execute("allocations on", host).success).toBe(false);
    expect(host.calls).toEqual(["allocations:true", "allocations:false"]);
  });

  it("submits every frame and holds repeated ones again, in debug registries only", () => {
    const host = recordingHost();
    host.setHoldFrames = (enabled) => host.calls.push(`hold:${enabled}`);
    const debug = createCommandRegistry({ includeDebug: true });
    const release = createCommandRegistry({ includeDebug: false });
    expect(debug.execute("holdframes off", host)).toEqual({ success: true, output: "holdframes off" });
    expect(debug.execute("holdframes on", host)).toEqual({ success: true, output: "holdframes on" });
    expect(debug.execute("holdframes maybe", host).success).toBe(false);
    expect(release.execute("holdframes off", host).success).toBe(false);
    expect(host.calls).toEqual(["hold:false", "hold:true"]);
  });

  it("ends Play's upscale at the output or at the view's size, in debug registries only", () => {
    const host = recordingHost();
    host.setFsrOutput = (output) => host.calls.push(`fsr:${output}`);
    const debug = createCommandRegistry({ includeDebug: true });
    const release = createCommandRegistry({ includeDebug: false });
    for (const output of ["view", "device"]) expect(debug.execute(`fsrdebug output ${output}`, host)).toEqual({ success: true, output: `fsrdebug output ${output}` });
    expect(debug.execute("fsrdebug output half", host).success).toBe(false);
    expect(debug.execute("fsrdebug sharpen view", host).success).toBe(false);
    expect(release.execute("fsrdebug output view", host).success).toBe(false);
    expect(host.calls).toEqual(["fsr:view", "fsr:device"]);
  });

  it("switches the Scene Layers' clears and their draws of several textures off and on, in debug registries only", () => {
    const host = recordingHost();
    host.setLayerDebug = (part, enabled) => host.calls.push(`layer:${part}:${enabled}`);
    const debug = createCommandRegistry({ includeDebug: true });
    const release = createCommandRegistry({ includeDebug: false });
    expect(debug.execute("layerdebug clears off", host)).toEqual({ success: true, output: "layerdebug clears off" });
    expect(debug.execute("layerdebug clears on", host)).toEqual({ success: true, output: "layerdebug clears on" });
    expect(debug.execute("layerdebug skipclears off", host)).toEqual({ success: true, output: "layerdebug skipclears off" });
    expect(debug.execute("layerdebug mixtextures on", host)).toEqual({ success: true, output: "layerdebug mixtextures on" });
    expect(debug.execute("layerdebug depth off", host).success).toBe(false);
    expect(release.execute("layerdebug clears off", host).success).toBe(false);
    expect(host.calls).toEqual(["layer:clears:false", "layer:clears:true", "layer:skipclears:false", "layer:mixtextures:true"]);
  });

  it("resets one part of Play's rendering by name, in debug registries only", () => {
    const host = recordingHost();
    host.resetRendering = (what) => host.calls.push(`reset:${what}`);
    const debug = createCommandRegistry({ includeDebug: true });
    const release = createCommandRegistry({ includeDebug: false });
    for (const what of ["graph", "shadows", "idle"]) expect(debug.execute(`renderreset ${what}`, host)).toEqual({ success: true, output: `renderreset ${what}` });
    expect(debug.execute("renderreset atlas", host).success).toBe(false);
    expect(release.execute("renderreset graph", host).success).toBe(false);
    expect(host.calls).toEqual(["reset:graph", "reset:shadows", "reset:idle"]);
  });

  it("starts, stops, serialises and times the GPU probes by name, in debug registries only", () => {
    const host = recordingHost();
    host.setGpuProbe = (action) => host.calls.push(`probe:${action}`);
    const debug = createCommandRegistry({ includeDebug: true });
    const release = createCommandRegistry({ includeDebug: false });
    for (const action of ["on", "serial", "timers", "burst", "off"]) expect(debug.execute(`gpuprobe ${action}`, host)).toEqual({ success: true, output: `gpuprobe ${action}` });
    expect(debug.execute("gpuprobe fences", host).success).toBe(false);
    expect(release.execute("gpuprobe on", host).success).toBe(false);
    expect(host.calls).toEqual(["probe:on", "probe:serial", "probe:timers", "probe:burst", "probe:off"]);
  });

  it("sets the fixed GPU load of every frame within its range, in debug registries only", () => {
    const host = recordingHost();
    host.setGpuLoad = (units) => host.calls.push(`load:${units}`);
    const debug = createCommandRegistry({ includeDebug: true });
    const release = createCommandRegistry({ includeDebug: false });
    for (const units of [8, 0]) expect(debug.execute(`gpuload ${units}`, host)).toEqual({ success: true, output: `gpuload ${units}` });
    for (const line of ["gpuload 65", "gpuload -1"]) expect(debug.execute(line, host).success).toBe(false);
    expect(release.execute("gpuload 8", host).success).toBe(false);
    expect(host.calls).toEqual(["load:8", "load:0"]);
  });

  it("says when Play draws its frames, sets it and returns to Play's own, in debug registries only", () => {
    const host = recordingHost();
    let forced: "animationFrame" | "afterUpdate" | null = null;
    host.setFramePhase = (phase) => { forced = phase; host.calls.push(`phase:${phase}`); };
    host.getFramePhase = () => forced ?? "afterUpdate";
    const debug = createCommandRegistry({ includeDebug: true });
    const release = createCommandRegistry({ includeDebug: false });
    expect(debug.execute("framephase", host)).toEqual({ success: true, output: "framephase afterupdate" });
    expect(debug.execute("framephase animationframe", host)).toEqual({ success: true, output: "framephase animationframe" });
    expect(debug.execute("framephase", host)).toEqual({ success: true, output: "framephase animationframe" });
    expect(debug.execute("framephase default", host)).toEqual({ success: true, output: "framephase afterupdate" });
    expect(debug.execute("framephase afterupdate", host)).toEqual({ success: true, output: "framephase afterupdate" });
    expect(debug.execute("framephase early", host).success).toBe(false);
    expect(release.execute("framephase", host).success).toBe(false);
    expect(host.calls).toEqual(["phase:animationFrame", "phase:null", "phase:afterUpdate"]);
  });

  it("says how Play waits under a frame cap, sets it and returns to Play's own, in debug registries only", () => {
    const host = recordingHost();
    let forced: "timer" | "everyFrame" | null = null;
    host.setFramePacing = (pacing) => { forced = pacing; host.calls.push(`pacing:${pacing}`); };
    host.getFramePacing = () => forced ?? "timer";
    const debug = createCommandRegistry({ includeDebug: true });
    expect(debug.execute("framepacing", host)).toEqual({ success: true, output: "framepacing timer" });
    expect(debug.execute("framepacing everyframe", host)).toEqual({ success: true, output: "framepacing everyframe" });
    expect(debug.execute("framepacing", host)).toEqual({ success: true, output: "framepacing everyframe" });
    expect(debug.execute("framepacing default", host)).toEqual({ success: true, output: "framepacing timer" });
    expect(debug.execute("framepacing timer", host)).toEqual({ success: true, output: "framepacing timer" });
    expect(debug.execute("framepacing late", host).success).toBe(false);
    expect(createCommandRegistry({ includeDebug: false }).execute("framepacing", host).success).toBe(false);
    expect(host.calls).toEqual(["pacing:everyFrame", "pacing:null", "pacing:timer"]);
  });

  it("hides Play's Scene Layers and shows them again, in debug registries only", () => {
    const host = recordingHost();
    host.setSceneLayers = (enabled) => host.calls.push(`layers:${enabled}`);
    const debug = createCommandRegistry({ includeDebug: true });
    const release = createCommandRegistry({ includeDebug: false });
    expect(debug.execute("scenelayers off", host)).toEqual({ success: true, output: "scenelayers off" });
    expect(debug.execute("scenelayers on", host)).toEqual({ success: true, output: "scenelayers on" });
    expect(release.execute("scenelayers off", host).success).toBe(false);
    expect(host.calls).toEqual(["layers:false", "layers:true"]);
  });

  it("starts and stops GPU-busy timing and stores the drawing-buffer start-up setting, in debug registries only", () => {
    const host = recordingHost();
    host.setGpuBusyProbe = (enabled) => host.calls.push(`gpubusy:${enabled}`);
    host.setPreserveDrawingBuffer = (enabled) => host.calls.push(`preserve:${enabled}`);
    const debug = createCommandRegistry({ includeDebug: true });
    const release = createCommandRegistry({ includeDebug: false });
    expect(debug.execute("gpubusy on", host)).toEqual({ success: true, output: "gpubusy on" });
    expect(debug.execute("gpubusy off", host)).toEqual({ success: true, output: "gpubusy off" });
    expect(debug.execute("preservebuffer off", host).success).toBe(true);
    expect(debug.execute("preservebuffer on", host).success).toBe(true);
    expect(debug.execute("preservebuffer maybe", host).success).toBe(false);
    expect(release.execute("gpubusy on", host).success).toBe(false);
    expect(release.execute("preservebuffer off", host).success).toBe(false);
    expect(host.calls).toEqual(["gpubusy:true", "gpubusy:false", "preserve:false", "preserve:true"]);
  });

  it("turns each post-processing effect a tier allows off and back on until a reset", () => {
    const host = recordingHost();
    const registry = createCommandRegistry({ includeDebug: false });
    registry.execute("quality ultra", host);
    const effects = () => Object.fromEntries(registry.execute("quality postprocessing", host).output.split("\n").slice(1).map((line) => line.trim().split(/ +/)));
    for (const effect of ["ambientOcclusion", "reflections", "volumetricLighting"]) {
      expect(registry.execute(`quality postprocessing ${effect} off`, host).success).toBe(true);
      expect(effects()[effect]).toBe("off");
    }
    expect(registry.execute("quality postprocessing ambientOcclusion maybe", host).success).toBe(false);
    expect(registry.execute("quality postprocessing resolutionScale off", host).success).toBe(false);
    // A reset returns the group to the project's (Medium) effects.
    registry.execute("quality postprocessing reset", host);
    expect(effects()).toMatchObject({ ambientOcclusion: "on", reflections: "on" });
  });

  it("runs core commands in every registry", () => {
    const host = recordingHost();
    const registry = createCommandRegistry({ includeDebug: false });
    expect(registry.execute("changescene level-2", host)).toEqual({
      success: true,
      output: "changed scene to level-2",
    });
    expect(registry.execute("quality high", host).success).toBe(true);
    expect(registry.execute("quality shadows high", host).success).toBe(true);
    expect(registry.execute("quality shadows reflections on", host).success).toBe(true);
    expect(registry.execute("quality resolution scale 0.75", host).success).toBe(true);
    expect(registry.execute("quality geometry lod off", host).success).toBe(true);
    expect(registry.execute("quality geometry distance 2", host).success).toBe(true);
    // Water setting names are canonicalized; their values stay for core to validate.
    expect(registry.execute("quality water meshdensity 1.25", host).success).toBe(true);
    expect(registry.execute("quality water reflections screenSpace", host).success).toBe(true);
    expect(registry.execute("quality water octaves 3", host).success).toBe(false);
    expect(registry.execute("quality postprocessing antialiasing low", host).success).toBe(true);
    expect(registry.execute("quality postprocessing antialiasing msaa4", host).success).toBe(false);
    expect(registry.execute("antialiasing method fxaa", host).output).toBe("antialiasing method fxaa");
    expect(registry.execute("antialiasing method", host).output).toBe("antialiasing method msaa");
    expect(registry.execute("antialiasing method msaa4", host).success).toBe(false);
    expect(registry.execute("framecap 30", host).success).toBe(true);
    expect(registry.execute("volume 0.5", host).success).toBe(true);
    expect(registry.execute("quit", host)).toEqual({
      success: true,
      output: "quit",
    });
    expect(host.calls).toEqual([
      "changeScene:level-2",
      "quality:all:high",
      "quality:shadows:high",
      "quality:shadows:reflections:on",
      "quality:resolution:scale:0.75",
      "quality:geometry:lod:off",
      "quality:geometry:distance:2",
      "quality:water:meshDensity:1.25",
      "quality:water:reflections:screenSpace",
      "quality:postprocessing:antialiasing:low",
      "quality:postprocessing:antialiasing:msaa4",
      "antialiasing:fxaa",
      "antialiasing:query",
      "framecap:30",
      "volume:0.5",
      "quit",
    ]);
  });

  it("accepts name=value arguments and quoted strings", () => {
    const host = recordingHost();
    const registry = createCommandRegistry();
    expect(
      registry.execute('changescene scene="my level"', host),
    ).toEqual({
      success: true,
      output: "changed scene to my level",
    });
    expect(host.calls).toEqual(["changeScene:my level"]);
  });

  it("rejects unknown commands without throwing", () => {
    const registry = createCommandRegistry();
    expect(registry.execute("not-a-command", recordingHost())).toEqual({
      success: false,
      output: "unknown command: not-a-command",
    });
  });

  it("reports stripped debug commands instead of unknown", () => {
    const registry = createCommandRegistry({ includeDebug: false });
    expect(registry.execute("showfps", recordingHost())).toEqual({
      success: false,
      output: "debug command 'showfps' is not available in this build",
    });
    expect(registry.execute("stat unit", recordingHost()).output).toContain(
      "stat unit",
    );
    expect(registry.execute("snapshot start", recordingHost()).success).toBe(
      false,
    );
  });

  it("runs debug-tier commands only when includeDebug is true", () => {
    const host = recordingHost();
    const registry = createCommandRegistry({ includeDebug: true });
    expect(registry.execute("showfps off", host).success).toBe(true);
    expect(registry.execute("stat memory", host).success).toBe(true);
    expect(registry.execute("pause", host).success).toBe(true);
    expect(registry.execute("freecam", host).success).toBe(true);
    expect(registry.execute("slomo 0.25", host).success).toBe(true);
    expect(registry.execute("dumplog", host)).toEqual({
      success: true,
      output: "log-tail",
    });
    expect(host.calls).toEqual([
      "showfps:false",
      "stat:memory:true",
      "pause",
      "freecam:true",
      "slomo:0.25",
    ]);
  });

  it("turns freecam on by default and off without pausing", () => {
    const host = recordingHost();
    const registry = createCommandRegistry({ includeDebug: true });
    expect(registry.execute("freecam", host)).toEqual({
      success: true,
      output: "freecam on",
    });
    expect(registry.execute("freecam off", host)).toEqual({
      success: true,
      output: "freecam off",
    });
    expect(host.calls).toEqual(["freecam:true", "freecam:false"]);
  });

  it("lists every command in help with a description of its own, never its name again", () => {
    const registry = createCommandRegistry({ includeDebug: true });
    const unexplained = registry.list().filter((command) => !command.description?.trim() || command.description === command.name);
    expect(unexplained.map((command) => command.name)).toEqual([]);
  });

  it("dumps actors and inspects by query", () => {
    const host = recordingHost();
    const registry = createCommandRegistry({ includeDebug: true });
    expect(registry.execute("shownav", host)).toEqual({
      success: true,
      output: "shownav on",
    });
    expect(registry.execute("dumpactors", host)).toEqual({
      success: true,
      output: "actor-dump",
    });
    expect(registry.execute("inspect Cube", host)).toEqual({
      success: true,
      output: "inspect:Cube",
    });
    expect(registry.execute("inspect", host)).toEqual({
      success: false,
      output: "inspect:(no name)",
    });
    expect(host.calls).toEqual(["shownav:true"]);
  });

  it("toggles showaudiodebug with true/false and on/off", () => {
    const host = recordingHost();
    const registry = createCommandRegistry({ includeDebug: true });
    expect(registry.execute("showaudiodebug true", host)).toEqual({
      success: true,
      output: "showaudiodebug on",
    });
    expect(registry.execute("showaudiodebug false", host)).toEqual({
      success: true,
      output: "showaudiodebug off",
    });
    expect(registry.execute("showaudiodebug on", host).success).toBe(true);
    expect(registry.execute("showaudiodebug off", host).success).toBe(true);
    expect(host.calls).toEqual([
      "showaudiodebug:true",
      "showaudiodebug:false",
      "showaudiodebug:true",
      "showaudiodebug:false",
    ]);
  });

  it("toggles actorboundingbox as an alias of showbounds", () => {
    const host = recordingHost();
    const registry = createCommandRegistry({ includeDebug: true });
    expect(registry.execute("actorboundingbox", host)).toEqual({
      success: true,
      output: "actorboundingbox on",
    });
    expect(registry.execute("showbounds off", host)).toEqual({
      success: true,
      output: "showbounds off",
    });
    expect(host.calls).toEqual(["showbounds:true", "showbounds:false"]);
  });

  it("coerces types and rejects bad enum values", () => {
    const registry = createCommandRegistry();
    expect(registry.execute("framecap nope", recordingHost())).toEqual({
      success: false,
      output: 'parameter "fps" expects int or reset, got "nope"',
    });
    expect(registry.execute("quality invalid", recordingHost()).success).toBe(false);
    expect(registry.execute("quality shadows budget -1", recordingHost()).success).toBe(false);
    expect(registry.execute("changescene", recordingHost()).success).toBe(false);
  });

  it("rejects settings the engine cannot honor instead of reporting success", () => {
    const host = {
      ...recordingHost(),
      changeScene: (scene: string) => scene === "level-2",
      dumpLog: () => "",
    };
    const registry = createCommandRegistry({ includeDebug: true });
    expect(registry.execute("changescene bogus", host)).toEqual({
      success: false,
      output: "unknown scene: bogus",
    });
    expect(registry.execute("volume -1", host).success).toBe(false);
    expect(registry.execute("volume 2", host).success).toBe(false);
    expect(registry.execute("slomo -2", host).success).toBe(false);
    expect(registry.execute("slomo 9", host).success).toBe(false);
    expect(host.calls).toEqual([]);
    // 0 is an intentional freeze, not an error.
    expect(registry.execute("slomo 0", host).success).toBe(true);
    expect(registry.execute("dumplog", host).output).toBe("(log is empty)");
  });

  it("lists the subcommands of a bare group word", () => {
    const registry = createCommandRegistry({ includeDebug: true });
    expect(registry.execute("stat", recordingHost())).toEqual({
      success: false,
      output: "usage: stat <unit|memory|draws|threads>",
    });
    expect(registry.execute("snapshot", recordingHost()).output).toBe(
      "usage: snapshot <start|stop>",
    );
  });

  it("prints current setter values when args are omitted", () => {
    const host = recordingHost();
    const registry = createCommandRegistry({ includeDebug: false });
    expect(registry.execute("volume", host)).toEqual({
      success: true,
      output: "volume 1",
    });
    expect(registry.execute("framecap", host)).toEqual({
      success: true,
      output: "framecap 60",
    });
    expect(registry.execute("quality shadows", host).output).toMatch(/^ {2}distance +15000$/m);
    expect(host.calls).toEqual([]);
  });

  it("queries the actual effective scale after a session override", () => {
    const host = recordingHost();
    const registry = createCommandRegistry({ includeDebug: false });
    expect(registry.execute("quality resolution scale 0.5", host).success).toBe(true);
    expect(registry.execute("quality resolution", host).output).toMatch(/^ {2}scale +0\.5$/m);
  });

  it("lists commands with help and details for one name", () => {
    const registry = createCommandRegistry({ includeDebug: true });
    registry.register(
      createUserCommand({
        name: "heal",
        description: "Heal the player",
        category: "game",
        parameters: [{ name: "amount", type: "float" }],
        run: () => ({ success: true, output: "" }),
      }),
    );
    const listed = registry.execute("help", recordingHost());
    expect(listed.success).toBe(true);
    expect(listed.output).toContain("changescene");
    expect(listed.output).toContain("heal");
    expect(listed.output).toContain("pause");
    const pauseHelp = registry.execute("help pause", recordingHost());
    expect(pauseHelp.success).toBe(true);
    expect(pauseHelp.output).toContain("pause");
    expect(pauseHelp.output.toLowerCase()).toContain("pause");
    expect(registry.execute("help stat unit", recordingHost())).toMatchObject({
      success: true,
      output: expect.stringMatching(/^stat unit — /),
    });
  });

  it("reports stripped names from help instead of unknown", () => {
    const registry = createCommandRegistry({ includeDebug: false });
    expect(registry.execute("help pause", recordingHost())).toEqual({
      success: false,
      output: "debug command 'pause' is not available in this build",
    });
  });

  it("runs resume and unpause", () => {
    const host = recordingHost();
    const registry = createCommandRegistry({ includeDebug: true });
    expect(registry.execute("resume", host)).toEqual({
      success: true,
      output: "resumed",
    });
    expect(registry.execute("unpause", host)).toEqual({
      success: true,
      output: "resumed",
    });
    expect(host.calls).toEqual(["resume", "resume"]);
  });

  it("prints current slomo when the rate is omitted", () => {
    const host = recordingHost();
    const registry = createCommandRegistry({ includeDebug: true });
    expect(registry.execute("slomo", host)).toEqual({
      success: true,
      output: "slomo 1",
    });
    expect(registry.execute("slomo 0.25", host)).toEqual({
      success: true,
      output: "slomo 0.25",
    });
    expect(registry.execute("slomo", host)).toEqual({
      success: true,
      output: "slomo 0.25",
    });
  });

  it("refuses user commands that overwrite reserved engine names", () => {
    const registry = createCommandRegistry({ includeDebug: true });
    registry.register(
      createUserCommand({
        name: "pause",
        description: "User pause",
        category: "game",
        parameters: [],
        run: () => ({ success: true, output: "user" }),
      }),
    );
    expect(registry.get("pause")?.tier).toBe("debug");
    expect(registry.execute("pause", recordingHost()).output).toBe("paused");
    const release = createCommandRegistry({ includeDebug: false });
    release.register(
      createUserCommand({
        name: "pause",
        description: "User pause",
        category: "game",
        parameters: [],
        run: () => ({ success: true, output: "user" }),
      }),
    );
    expect(release.get("pause")).toBeUndefined();
    expect(release.execute("pause", recordingHost()).success).toBe(false);
  });
});
