import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import type { ControlMessage } from "@haptic/bridge";
import { createDefaultSceneLayer, type InputAssetDefinition } from "@haptic/core";
import { loadedBackendModules } from "@haptic/physics";
import { resetHavokModuleCache, resetLoadedBackendModules } from "@haptic/physics/testing";
import {
  createRuntimeFromLoad,
  runtimeOptionsFromLoadControl,
  shouldSpawnScriptedActor,
  unmatchedScriptSpawns,
} from "./play-load";

/** An Input Action asset whose guid is its name, bound to keyboard keys. */
function keyAction(name: string, codes: readonly string[]): InputAssetDefinition {
  return {
    guid: name,
    type: "InputAction",
    name,
    valueType: "button",
    bindings: codes.map((code, index) => ({ id: `${name}-${index}`, device: "key", code })),
  };
}

describe("runtimeOptionsFromLoadControl", () => {
  it("maps a load control message onto runtime physics options", () => {
    const msg = {
      type: "load",
      sceneAssetGuid: "play-scene",
      seed: 7,
      physicsWorld: "2d",
      gravity: [0, -20, 0],
      havokWasmUrl: "/havok/HavokPhysics.wasm",
    } satisfies ControlMessage;
    expect(runtimeOptionsFromLoadControl(msg)).toEqual({
      seed: 7,
      cooperativeSceneLoading: true,
      deferSceneLoadingPaint: true,
      deferSceneModelsReady: true,
      // No Physics Rate or step budget sent: 60 Hz and four steps.
      dt: 1 / 60,
      maxPhysicsStepsPerFrame: 4,
      physicsWorld: "2d",
      gravity: [0, -20, 0],
      havokWasmUrl: "/havok/HavokPhysics.wasm",
      playScene: undefined,
      playSceneGuid: "play-scene",
      gameInstanceClass: undefined,
      sceneLibrary: undefined,
      sceneGuidByKey: undefined,
      sceneLayerLibrary: undefined,
      includeDebugCommands: undefined,
      infiniteLoopDetection: undefined,
      loopCount: undefined,
    });
  });

  it("forwards infinite loop detection settings onto the runtime", () => {
    expect(
      runtimeOptionsFromLoadControl({
        type: "load",
        sceneAssetGuid: "play-scene",
        includeDebugCommands: true,
        infiniteLoopDetection: false,
        loopCount: 42,
      }),
    ).toMatchObject({
      includeDebugCommands: true,
      infiniteLoopDetection: false,
      loopCount: 42,
    });
  });

  it("forwards the release player's trace debug draw switch and leaves Play's unset", () => {
    expect(runtimeOptionsFromLoadControl({ type: "load", sceneAssetGuid: "play-scene", traceDebugDraw: false }))
      .toMatchObject({ traceDebugDraw: false });
    expect(runtimeOptionsFromLoadControl({ type: "load", sceneAssetGuid: "play-scene" })).not.toHaveProperty("traceDebugDraw");
  });

  it("forwards the host's environment with unknown fields at their defaults, and leaves it unset when absent", () => {
    const environment = { platform: "Android", touchDevice: true, inEditor: false, developmentBuild: false } as const;
    expect(runtimeOptionsFromLoadControl({ type: "load", sceneAssetGuid: "play-scene", environment }))
      .toMatchObject({ environment });
    const forged = { platform: "Amiga", touchDevice: 1 } as unknown as typeof environment;
    expect(runtimeOptionsFromLoadControl({ type: "load", sceneAssetGuid: "play-scene", environment: forged }))
      .toMatchObject({ environment: { platform: "Other", touchDevice: false, inEditor: false, developmentBuild: true } });
    expect(runtimeOptionsFromLoadControl({ type: "load", sceneAssetGuid: "play-scene" })).not.toHaveProperty("environment");
  });

  it("forwards the project's color palettes onto the runtime, and leaves them unset when absent", () => {
    const colorPalettes = [{ id: "brand", name: "Brand", swatches: [{ id: "primary", name: "Primary", color: [1, 0, 0, 1] as [number, number, number, number] }] }];
    expect(runtimeOptionsFromLoadControl({ type: "load", sceneAssetGuid: "play-scene", colorPalettes }))
      .toMatchObject({ colorPalettes });
    expect(runtimeOptionsFromLoadControl({ type: "load", sceneAssetGuid: "play-scene" })).not.toHaveProperty("colorPalettes");
  });

  it("forwards audioAssetGuids onto the runtime", () => {
    expect(
      runtimeOptionsFromLoadControl({
        type: "load",
        sceneAssetGuid: "play-scene",
        audioAssetGuids: ["audio-1", "audio-2"],
      }),
    ).toMatchObject({
      audioAssetGuids: ["audio-1", "audio-2"],
    });
  });

  it("forwards animClipCatalog onto the runtime", () => {
    expect(
      runtimeOptionsFromLoadControl({
        type: "load",
        sceneAssetGuid: "play-scene",
        animClipCatalog: [
          {
            guid: "walk-1",
            type: "Animation",
            name: "Walk",
            clipName: "Walk",
            durationMs: 200,
          },
        ],
      }),
    ).toMatchObject({
      animClipCatalog: [
        {
          guid: "walk-1",
          type: "Animation",
          name: "Walk",
          clipName: "Walk",
          durationMs: 200,
        },
      ],
    });
  });

  it("holds every load's Scene for the host's loading paint and model readiness", () => {
    expect(
      runtimeOptionsFromLoadControl({
        type: "load",
        sceneAssetGuid: "play-scene",
      }),
    ).toMatchObject({
      deferSceneModelsReady: true,
      deferSceneLoadingPaint: true,
    });
  });

  it("forwards gameInstanceClass and a scene library for changescene", () => {
    const scene = { name: "Level2", actors: [] };
    expect(
      runtimeOptionsFromLoadControl({
        type: "load",
        sceneAssetGuid: "play-scene",
        gameInstanceClass: "MyGame",
        scenes: [{ guid: "Level2", scene: scene as never }],
      }),
    ).toMatchObject({
      gameInstanceClass: "MyGame",
      sceneLibrary: { Level2: scene },
      sceneGuidByKey: { Level2: "Level2" },
    });
  });

  it("forwards SceneLayer documents onto the runtime compositor library", () => {
    const layer = { name: "HUD", actors: [] };
    expect(
      runtimeOptionsFromLoadControl({
        type: "load",
        sceneAssetGuid: "play-scene",
        sceneLayers: [{ guid: "hud", layer: layer as never }],
      }),
    ).toMatchObject({
      sceneLayerLibrary: { hud: layer, HUD: layer },
    });
  });

  it("maps a scene display name back to the asset guid", () => {
    const scene = { name: "Level 2", actors: [] };
    expect(
      runtimeOptionsFromLoadControl({
        type: "load",
        sceneAssetGuid: "play-scene",
        scenes: [{ guid: "scene-2", scene: scene as never }],
      }),
    ).toMatchObject({
      sceneLibrary: { "scene-2": scene, "Level 2": scene },
      sceneGuidByKey: { "scene-2": "scene-2", "Level 2": "scene-2" },
    });
  });

  it("keeps guid keys and the first Scene's display name when names collide", () => {
    const first = { name: "Level", actors: [] };
    const second = { name: "Level", actors: [] };
    const namedLikeKey = { name: "first", actors: [] };
    const options = runtimeOptionsFromLoadControl({
      type: "load",
      sceneAssetGuid: "play-scene",
      scenes: [
        { guid: "first", scene: first as never },
        { guid: "second", scene: second as never },
        { guid: "third", scene: namedLikeKey as never },
      ],
      sceneCatalog: [{ guid: "cold", name: "Cold" }, { guid: "cold-copy", name: "Cold" }],
    });
    expect(options.sceneGuidByKey).toEqual({
      first: "first", second: "second", third: "third", cold: "cold", "cold-copy": "cold-copy",
      Cold: "cold", Level: "first",
    });
    expect(options.sceneLibrary).toEqual({ first, second, third: namedLikeKey, Level: first });
  });

  it("defaults to a 3d world when the load message omits physics fields", () => {
    expect(
      runtimeOptionsFromLoadControl({
        type: "load",
        sceneAssetGuid: "play-scene",
      }),
    ).toEqual({
      seed: 1,
      cooperativeSceneLoading: true,
      deferSceneLoadingPaint: true,
      deferSceneModelsReady: true,
      // No Physics Rate or step budget sent: 60 Hz and four steps.
      dt: 1 / 60,
      maxPhysicsStepsPerFrame: 4,
      physicsWorld: "3d",
      gravity: [0, -9.81, 0],
      havokWasmUrl: undefined,
      playScene: undefined,
      playSceneGuid: "play-scene",
      gameInstanceClass: undefined,
      sceneLibrary: undefined,
      sceneGuidByKey: undefined,
      sceneLayerLibrary: undefined,
      includeDebugCommands: undefined,
      infiniteLoopDetection: undefined,
      loopCount: undefined,
    });
  });
});

describe("runtimeOptionsFromLoadControl", () => {
  it("passes the Garbage Collection Interval to the session only when the host sends one", () => {
    expect(runtimeOptionsFromLoadControl({ type: "load", sceneAssetGuid: "empty", garbageCollectionIntervalSeconds: 15 }).garbageCollectionIntervalSeconds).toBe(15);
    expect(runtimeOptionsFromLoadControl({ type: "load", sceneAssetGuid: "empty" })).not.toHaveProperty("garbageCollectionIntervalSeconds");
  });

  it("turns the Physics Rate into the fixed step and keeps both physics settings within their ranges", () => {
    const options = (physicsRate?: number, maxPhysicsStepsPerFrame?: number) => {
      const { dt, maxPhysicsStepsPerFrame: maxSteps } =
        runtimeOptionsFromLoadControl({ type: "load", sceneAssetGuid: "empty", physicsRate, maxPhysicsStepsPerFrame });
      return [dt, maxSteps];
    };
    expect(options()).toEqual([1 / 60, 4]);
    expect(options(120, 2)).toEqual([1 / 120, 2]);
    expect(options(1000, 0)).toEqual([1 / 240, 1]);
    expect(options(10, 20)).toEqual([1 / 30, 8]);
    expect(options(Number.NaN, Number.NaN)).toEqual([1 / 60, 4]);
  });
});

describe("createRuntimeFromLoad", () => {
  it("queries the configured frame cap, overrides it for the session, and restores it on reload", () => {
    const message = { type: "load" as const, sceneAssetGuid: "empty", frameCap: 30 };
    const runtime = createRuntimeFromLoad(message, () => {});
    try {
      expect(runtime.executeConsoleCommand("framecap").output).toBe("framecap 30");
      expect(runtime.executeConsoleCommand("framecap 15").output).toBe("framecap 15");
      expect(runtime.executeConsoleCommand("framecap").output).toBe("framecap 15");
      expect(message.frameCap).toBe(30);
    } finally {
      runtime.stop();
    }
    const next = createRuntimeFromLoad(message, () => {});
    try {
      expect(next.executeConsoleCommand("framecap").output).toBe("framecap 30");
    } finally {
      next.stop();
    }
  });

  it.each([
    ["KeyF", "Fire"],
    ["KeyH", "Jump"],
    ["KeyG", "Jump"],
    ["Space", null],
  ])("H13: a load uses the authored %s binding", (code, action) => {
    const message = {
      type: "load" as const,
      sceneAssetGuid: "empty",
      inputAssets: [keyAction("Fire", ["KeyF"]), keyAction("Jump", ["KeyH", "KeyG"])],
    };
    const runtime = createRuntimeFromLoad(message, () => {});
    try {
      runtime.start();
      runtime.pushInput([{ kind: "key", tick: 0, code, phase: "down" }]);
      runtime.tick();
      const pressed = Object.entries(runtime.getResolvedInput().actions).filter(([, state]) => state.pressed).map(([name]) => name);
      expect(pressed).toEqual(action ? [action] : []);
    } finally {
      runtime.stop();
    }
  });

  it("H13: explicitly deleted mappings stay empty at runtime", () => {
    const message = { type: "load" as const, sceneAssetGuid: "empty", inputAssets: [] };
    const runtime = createRuntimeFromLoad(message, () => {});
    try {
      runtime.start();
      runtime.pushInput([{ kind: "key", tick: 0, code: "Space", phase: "down" }]);
      runtime.tick();
      expect(runtime.getResolvedInput().actions).toEqual({});
      expect(runtime.getResolvedInput().axes2D).toEqual({});
    } finally { runtime.stop(); }
  });

  afterEach(() => {
    resetLoadedBackendModules();
  });

  it("loads Havok and a separate Rapier world for a SceneLayer that enables physics", async () => {
    resetLoadedBackendModules();
    const runtime = createRuntimeFromLoad(
      {
        type: "load",
        sceneAssetGuid: "play-scene",
        physicsWorld: "3d",
        sceneLayers: [{ guid: "overlay", layer: { ...createDefaultSceneLayer(), settings: { ...createDefaultSceneLayer().settings, physicsEnabled: true } } }],
      },
      () => {},
    );
    await runtime.loadPhysics();
    const layer = runtime.createSceneLayer("overlay", 0)!;
    expect(runtime.getPhysicsSync()!.getBackend().constructor.name).toBe(
      "HavokPhysicsBackend",
    );
    expect(runtime.getSceneLayerPhysicsSync(layer.guid)!.getBackend().constructor.name).toBe(
      "Rapier2DPhysicsBackend",
    );
    expect(loadedBackendModules.havok).toBe(true);
    expect(loadedBackendModules.rapier).toBe(true);
    runtime.stop();
  });

  it("does not load Rapier for SceneLayers without physics in a 3d session", async () => {
    resetLoadedBackendModules();
    const runtime = createRuntimeFromLoad(
      {
        type: "load",
        sceneAssetGuid: "play-scene",
        physicsWorld: "3d",
        sceneLayers: [{ guid: "overlay", layer: createDefaultSceneLayer() }],
      },
      () => {},
    );
    await runtime.loadPhysics();
    const layer = runtime.createSceneLayer("overlay", 0)!;
    expect(runtime.getSceneLayerPhysicsSync(layer.guid)).toBeNull();
    expect(loadedBackendModules.havok).toBe(true);
    expect(loadedBackendModules.rapier).toBe(false);
    runtime.stop();
  });

  it("loadPhysics for a 2d load becomes Rapier2DPhysicsBackend and skips Havok", async () => {
    resetLoadedBackendModules();
    const runtime = createRuntimeFromLoad(
      {
        type: "load",
        sceneAssetGuid: "play-scene",
        physicsWorld: "2d",
      },
      () => {},
    );
    await runtime.loadPhysics();
    expect(runtime.getPhysicsSync()!.getBackend().constructor.name).toBe(
      "Rapier2DPhysicsBackend",
    );
    expect(loadedBackendModules.rapier).toBe(true);
    expect(loadedBackendModules.havok).toBe(false);
    runtime.stop();
  });

  it("loadPhysics forwards havokWasmUrl to the Havok wasm loader", async () => {
    resetHavokModuleCache();
    resetLoadedBackendModules();
    const requested: string[] = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      requested.push(String(input));
      const bytes = readFileSync(
        new URL(
          "../../../apps/editor/public/havok/HavokPhysics.wasm",
          import.meta.url,
        ),
      );
      return new Response(Uint8Array.from(bytes).buffer);
    }) as typeof fetch;
    try {
      const runtime = createRuntimeFromLoad(
        {
          type: "load",
          sceneAssetGuid: "play-scene",
          physicsWorld: "3d",
          havokWasmUrl: "https://editor.test/havok/HavokPhysics.wasm",
        },
        () => {},
      );
      await runtime.loadPhysics();
      expect(
        requested.some((url) => url.includes("/havok/HavokPhysics.wasm")),
      ).toBe(true);
      expect(runtime.getPhysicsSync()!.getBackend().constructor.name).toBe(
        "HavokPhysicsBackend",
      );
      runtime.stop();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("preloadPhysics starts the Havok download that loadPhysics then installs, without a second request", async () => {
    resetHavokModuleCache();
    const requested: string[] = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      requested.push(String(input));
      const bytes = readFileSync(new URL("../../../apps/editor/public/havok/HavokPhysics.wasm", import.meta.url));
      return new Response(Uint8Array.from(bytes).buffer);
    }) as typeof fetch;
    try {
      const runtime = createRuntimeFromLoad({
        type: "load", sceneAssetGuid: "play-scene", physicsWorld: "3d",
        havokWasmUrl: "https://editor.test/havok/HavokPhysics.wasm",
      }, () => {});
      runtime.preloadPhysics();
      await vi.waitFor(() => expect(requested).toEqual(["https://editor.test/havok/HavokPhysics.wasm"]));
      await runtime.loadPhysics();
      expect(requested).toHaveLength(1);
      expect(runtime.getPhysicsSync()!.getBackend().constructor.name).toBe("HavokPhysicsBackend");
      runtime.stop();
    } finally {
      globalThis.fetch = originalFetch;
      resetHavokModuleCache();
    }
  });
});

describe("unmatchedScriptSpawns", () => {
  it("drops spawn entries whose class already exists in the scene", () => {
    expect(
      unmatchedScriptSpawns(
        [{ classId: "Mover" }, { classId: "Extra" }],
        new Set(["Mover"]),
      ),
    ).toEqual([{ classId: "Extra" }]);
  });

  it("drops GameInstance, FunctionLibrary, and editor classes so they do not auto-spawn as Actors", () => {
    expect(
      unmatchedScriptSpawns(
        [
          { classId: "Mover" },
          { classId: "GameInstance" },
          { classId: "FunctionLibrary" },
          { classId: "EditorUtilityObject" },
          { classId: "EditorFunctionLibrary" },
          { classId: "SceneLayer" },
          { classId: "Scene" },
          { classId: "Scene:abc" },
        ],
        new Set(),
      ),
    ).toEqual([{ classId: "Mover" }]);
  });

  it("does not treat Scene:{guid} graphs as spawnable Actors", () => {
    expect(shouldSpawnScriptedActor("Scene")).toBe(false);
    expect(shouldSpawnScriptedActor("Scene:abc")).toBe(false);
    expect(shouldSpawnScriptedActor("Mover")).toBe(true);
  });
});


it("uses input asset identities and controls through worker load, including an explicit empty catalog", () => {
  const inputAssets = [{ guid: "jump", name: "Jump", type: "InputAction" as const, valueType: "button" as const, bindings: [{ id: "keyboard", device: "key" as const, code: "KeyJ" }] }];
  for (const assets of [inputAssets, []]) {
    const runtime = createRuntimeFromLoad({ type: "load", sceneAssetGuid: "empty", inputAssets: assets }, () => {});
    try {
      runtime.start();
      runtime.pushInput([{ kind: "key", tick: 0, code: "KeyJ", phase: "down" }]);
      runtime.tick();
      expect(runtime.getResolvedInput().inputs.jump?.held ?? false).toBe(assets.length > 0);
      expect(runtime.getResolvedInput().actions.Confirm).toBeUndefined();
    } finally { runtime.stop(); }
  }
});
