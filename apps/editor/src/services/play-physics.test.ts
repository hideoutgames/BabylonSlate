import { afterEach, describe, expect, it, vi } from "vitest";
import { normalizeScene } from "@haptic/core";
import { createRuntimeFromLoad } from "@haptic/runtime";
import {
  canonicalPlaySceneGuid,
  playLoadControl,
  playPhysicsFromOpenDocuments,
  playSceneFromOpenDocuments,
  playSceneRefFromOpenDocuments,
  playIsEnabled,
  resolvePlayScene,
  resolvePreviewStartupGuid,
} from "./play-physics";

describe("playLoadControl", () => {
  it("initializes console readback with the editor session frame cap", () => {
    const runtime = createRuntimeFromLoad(playLoadControl({ frameCap: 30 }), () => {});
    try {
      expect(runtime.executeConsoleCommand("framecap").output).toBe("framecap 30");
    } finally {
      runtime.stop();
    }
  });

  it("tells the console that Automatic chose the session's frame cap, until a command sets one", () => {
    const runtime = createRuntimeFromLoad(playLoadControl({ frameCap: 30, frameCapAutomatic: true }), () => {});
    const output = (line: string) => runtime.executeConsoleCommand(line).output;
    try {
      expect(output("framecap")).toBe("framecap 30 (Automatic)");
      expect(output("framecap 30")).toBe("framecap 30");
      expect(output("framecap 0")).toBe("framecap 0 (display refresh rate)");
      expect(output("framecap reset")).toBe("framecap 30 (Automatic)");
    } finally {
      runtime.stop();
    }
    const computer = createRuntimeFromLoad(playLoadControl({ frameCap: 0, frameCapAutomatic: true }), () => {});
    try {
      expect(computer.executeConsoleCommand("framecap").output).toBe("framecap 0 (display refresh rate, Automatic)");
    } finally {
      computer.stop();
    }
  });

  it.each([
    { traceByteBudget: 1024, retainedTicks: [] },
    { traceByteBudget: 32 * 1024, retainedTicks: [1, 2, 3, 4, 5, 6, 7, 8] },
  ])("retains trace frames according to the Play load budget of $traceByteBudget bytes", ({ traceByteBudget, retainedTicks }) => {
    const runtime = createRuntimeFromLoad(playLoadControl({
      traceByteBudget,
      scene: normalizeScene({ name: "Trace", actors: [] }),
    }), () => {});
    try {
      const world = runtime.getWorld();
      const actor = world.createActor({
        classId: "Actor",
        guid: "trace-probe",
        variables: { payload: "x".repeat(1024) },
      });
      world.spawnActorNow(actor);
      runtime.start();
      runtime.executeConsoleCommand("snapshot start");
      for (let i = 0; i < 8; i++) runtime.tick();
      runtime.executeConsoleCommand("snapshot stop");
      expect(runtime.stopTrace()?.frames.map((frame) => frame.tickIndex)).toEqual(retainedTicks);
      expect(runtime.stopTrace()?.retention).toMatchObject(traceByteBudget === 1024
        ? { byteBudget: traceByteBudget, complete: false, droppedFrames: 1, stopReason: "oversized-frame" }
        : { byteBudget: traceByteBudget, complete: true, droppedFrames: 0, stopReason: "requested" });
    } finally {
      runtime.stop();
    }
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it.each(["/", "/BabylonSlate/"])(
    "loads Havok from the editor deployment at %s in every Play host",
    (base) => {
      vi.stubEnv("BASE_URL", base);
      vi.stubGlobal("location", { origin: "https://hideoutgames.github.io" });
      const expected = `https://hideoutgames.github.io${base}havok/HavokPhysics.wasm`;
      expect(playLoadControl({}).havokWasmUrl).toBe(expected);
    },
  );

  it("forwards scene physics world, gravity, and the vendored Havok wasm URL", () => {
    const msg = playLoadControl({
      physicsWorld: "2d",
      gravity: [0, -20, 0],
    });
    expect(msg.type).toBe("load");
    expect(msg.sceneAssetGuid).toBe("play-scene");
    expect(msg.physicsWorld).toBe("2d");
    expect(msg.gravity).toEqual([0, -20, 0]);
    expect(msg.havokWasmUrl).toMatch(/\/havok\/HavokPhysics\.wasm$/);
  });

  const scene = { name: "Main", viewportMode: "3d" as const, actors: [] };
  const layer = { name: "HUD", actors: [] };
  const clip = {
    guid: "walk-1",
    type: "Animation",
    name: "Walk",
    clipName: "Walk",
    durationMs: 200,
  };
  const catalogEntry = {
    guid: "rifle", name: "Rifle", type: "Class", path: "assets/Rifle.class.hasset", classId: "Rifle",
    dependencies: [], requiredDependencies: [],
  };
  it.each([
    {
      field: "the authored scene document",
      input: { sceneAssetGuid: "scene:assets/main.scene.hasset", scene: scene as never },
      expected: { sceneAssetGuid: "scene:assets/main.scene.hasset", scene },
    },
    {
      field: "gameInstanceClass and extra scenes for changescene",
      input: {
        gameInstanceClass: "MyGame",
        scenes: [{ guid: "Level2", scene: scene as never }],
        sceneNavmeshBytes: { Level2: new Uint8Array([2]) },
      },
      expected: {
        gameInstanceClass: "MyGame",
        scenes: [{ guid: "Level2", scene }],
        sceneNavmeshBytes: { Level2: new Uint8Array([2]) },
      },
    },
    {
      field: "infinite loop detection",
      input: { infiniteLoopDetection: false, loopCount: 50 },
      expected: { infiniteLoopDetection: false, loopCount: 50 },
    },
    {
      field: "audioAssetGuids",
      input: { audioAssetGuids: ["audio-1"] },
      expected: { audioAssetGuids: ["audio-1"] },
    },
    {
      field: "SceneLayer documents",
      input: { sceneLayers: [{ guid: "hud", layer: layer as never }] },
      expected: { sceneLayers: [{ guid: "hud", layer }] },
    },
    {
      field: "animClipCatalog",
      input: { animClipCatalog: [clip] },
      expected: { animClipCatalog: [clip] },
    },
    {
      field: "the packaged asset catalog",
      input: { assetCatalog: [catalogEntry] },
      expected: { assetCatalog: [catalogEntry] },
    },
  ])("forwards $field onto the load message", ({ input, expected }) => {
    expect(playLoadControl(input)).toMatchObject(expected);
  });

  it("defaults to a 3d world and standard gravity", () => {
    const msg = playLoadControl({});
    expect(msg.physicsWorld).toBe("3d");
    expect(msg.gravity).toEqual([0, -981, 0]);
    expect(msg.sceneAssetGuid).toBe("play-scene");
  });
});

describe("playPhysicsFromOpenDocuments", () => {
  it("uses an asset guid for runtime scene changes when the path is indexed", () => {
    const scene = {
      sceneAssetGuid: "scene:assets/main.scene.hasset",
      scene: normalizeScene({ name: "Main" }),
      path: "assets/main.scene.hasset",
    };
    expect(
      canonicalPlaySceneGuid(scene, (path) =>
        path === scene.path ? "scene-guid-main" : null,
      ),
    ).toBe("scene-guid-main");
    expect(canonicalPlaySceneGuid(scene, () => null)).toBe(
      "scene:assets/main.scene.hasset",
    );
  });

  it("reads physicsWorld and gravity from the active scene document", () => {
    expect(
      playPhysicsFromOpenDocuments(
        [
          {
            id: "scene:level",
            ref: { kind: "scene" },
            content: {
              settings: { physicsWorld: "2d", gravity: [0, -12, 0] },
            },
          },
        ],
        "scene:level",
      ),
    ).toEqual({
      physicsWorld: "2d",
      gravity: [0, -12, 0],
    });
  });

  it("falls back to the first open scene when the active tab is not a scene", () => {
    expect(
      playPhysicsFromOpenDocuments(
        [
          {
            id: "graph:main",
            ref: { kind: "graph" },
            content: {},
          },
          {
            id: "scene:level",
            ref: { kind: "scene" },
            content: {
              settings: { physicsWorld: "3d", gravity: [0, -9.81, 0] },
            },
          },
        ],
        "graph:main",
      ),
    ).toEqual({
      physicsWorld: "3d",
      gravity: [0, -9.81, 0],
    });
  });

  it("falls back to 3d defaults when no scene is open", () => {
    expect(playPhysicsFromOpenDocuments([], null)).toEqual({
      physicsWorld: "3d",
      gravity: [0, -981, 0],
    });
  });
});

describe("playSceneRefFromOpenDocuments", () => {
  // A Scene with thousands of actors: naming it, or enabling Play for it, must not walk it.
  const unread = new Proxy({}, { get() { throw new Error("The scene content was read."); } });
  const documents = [
    { id: "scene:a", ref: { kind: "scene", path: "assets/a.scene.hasset" }, content: unread },
    { id: "scene:b", ref: { kind: "scene", path: "assets/b.scene.hasset" }, content: unread },
  ];

  it("names the active scene, else the first open one, without reading its content", () => {
    expect(playSceneRefFromOpenDocuments(documents, "scene:b")).toEqual({
      sceneAssetGuid: "scene:b",
      path: "assets/b.scene.hasset",
    });
    expect(playSceneRefFromOpenDocuments(documents, null)).toEqual({
      sceneAssetGuid: "scene:a",
      path: "assets/a.scene.hasset",
    });
  });

  it("finds nothing for a scene tab without content, like playSceneFromOpenDocuments", () => {
    const empty = [{ id: "scene:c", ref: { kind: "scene" }, content: null }];
    expect(playSceneRefFromOpenDocuments(empty, "scene:c")).toBeNull();
    expect(playSceneFromOpenDocuments(empty, "scene:c")).toBeNull();
  });

  it("lets Play be enabled for an open scene without reading it", () => {
    expect(playIsEnabled(documents, "scene:a")).toBe(true);
  });
});

describe("playSceneFromOpenDocuments", () => {
  it("returns the active scene document payload for Play load", () => {
    const content = {
      name: "Level",
      viewportMode: "2d" as const,
      settings: { physicsWorld: "2d" },
      actors: [{ id: "hero", name: "Hero" }],
    };
    expect(
      playSceneFromOpenDocuments(
        [
          {
            id: "scene:assets/level.scene.hasset",
            ref: { kind: "scene", path: "assets/level.scene.hasset" },
            content,
          },
        ],
        "scene:assets/level.scene.hasset",
      ),
    ).toEqual({
      sceneAssetGuid: "scene:assets/level.scene.hasset",
      scene: normalizeScene(content),
      path: "assets/level.scene.hasset",
    });
  });

  it("returns null when no scene document is open", () => {
    expect(playSceneFromOpenDocuments([], null)).toBeNull();
  });

  it("playIsEnabled is true without a scene tab when Preview Build is on", () => {
    expect(
      playIsEnabled(
        [{ id: "graph:main", ref: { kind: "graph" }, content: {} }],
        "graph:main",
        { previewBuild: true },
      ),
    ).toBe(true);
  });

  it("playIsEnabled is true without a scene tab when Play from Scene is off and startup exists", () => {
    expect(
      playIsEnabled(
        [{ id: "graph:main", ref: { kind: "graph" }, content: {} }],
        "graph:main",
        { playFromScene: false, hasStartupScene: true },
      ),
    ).toBe(true);
  });

  it("playIsEnabled is true without a scene tab when Play from Scene is on and startup exists", () => {
    expect(
      playIsEnabled(
        [{ id: "graph:main", ref: { kind: "graph" }, content: {} }],
        "graph:main",
        { playFromScene: true, hasStartupScene: true },
      ),
    ).toBe(true);
  });

  it("playIsEnabled is true when a scene tab is open even if it is not active", () => {
    expect(
      playIsEnabled(
        [
          { id: "content-browser", ref: { kind: "content-browser" }, content: null },
          {
            id: "scene:level",
            ref: { kind: "scene" },
            content: { name: "Level", actors: [] },
          },
        ],
        "content-browser",
      ),
    ).toBe(true);
  });

  it("resolvePlayScene falls back to startup when Play from Scene is on and no scene tab is open", () => {
    const fallback = {
      sceneAssetGuid: "startup-guid",
      scene: normalizeScene({
        name: "Main",
        viewportMode: "3d" as const,
        actors: [{ id: "hero", name: "Hero" }],
      }),
    };
    expect(
      resolvePlayScene({
        documents: [
          { id: "graph:main", ref: { kind: "graph" }, content: {} },
        ],
        activeDocumentId: "graph:main",
        playFromScene: true,
        fallback,
      }),
    ).toEqual(fallback);
  });

  it("resolvePlayScene ignores the open tab when Play from Scene is off", () => {
    const open = {
      name: "Level",
      viewportMode: "2d" as const,
      actors: [{ id: "open", name: "Open" }],
    };
    const fallback = {
      sceneAssetGuid: "startup-guid",
      scene: normalizeScene({
        name: "Main",
        actors: [{ id: "hero", name: "Hero" }],
      }),
    };
    expect(
      resolvePlayScene({
        documents: [
          {
            id: "scene:assets/level.scene.hasset",
            ref: { kind: "scene" },
            content: open,
          },
        ],
        activeDocumentId: "scene:assets/level.scene.hasset",
        playFromScene: false,
        fallback,
      }),
    ).toEqual(fallback);
  });

  it("resolvePlayScene prefers an open scene tab over the startup fallback", () => {
    const open = {
      name: "Level",
      viewportMode: "2d" as const,
      actors: [{ id: "open", name: "Open" }],
    };
    const fallback = {
      sceneAssetGuid: "scene:assets/main.scene.hasset",
      scene: normalizeScene({
        name: "Main",
        actors: [{ id: "hero", name: "Hero" }],
      }),
    };
    expect(
      resolvePlayScene({
        documents: [
          {
            id: "scene:assets/level.scene.hasset",
            ref: { kind: "scene" },
            content: open,
          },
        ],
        activeDocumentId: "scene:assets/level.scene.hasset",
        fallback,
      }),
    ).toEqual({
      sceneAssetGuid: "scene:assets/level.scene.hasset",
      scene: normalizeScene(open),
    });
  });
});

describe("resolvePreviewStartupGuid", () => {
  it("uses the open scene guid when Play from Scene is on", () => {
    expect(
      resolvePreviewStartupGuid({
        playFromScene: true,
        openSceneGuid: "open-guid",
        startupSceneGuid: "startup-guid",
      }),
    ).toBe("open-guid");
  });

  it("falls back to project startup when Play from Scene is on but no scene is open", () => {
    expect(
      resolvePreviewStartupGuid({
        playFromScene: true,
        openSceneGuid: null,
        startupSceneGuid: "startup-guid",
      }),
    ).toBe("startup-guid");
  });

  it("always uses project startup when Play from Scene is off", () => {
    expect(
      resolvePreviewStartupGuid({
        playFromScene: false,
        openSceneGuid: "open-guid",
        startupSceneGuid: "startup-guid",
      }),
    ).toBe("startup-guid");
  });
});
