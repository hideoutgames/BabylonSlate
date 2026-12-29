import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  applyScalabilityPatch,
  normalizeScalabilitySettings,
  QUALITY_GROUPS,
  qualityGroupLabel,
  qualityPresetPatch,
  qualitySettingPatch,
  RENDER_QUALITY_PROFILES,
  resolveRenderingQuality,
} from "@haptic/core";
import {
  defaultEngineSettings,
  type EngineSettings,
  engineSettingsSchema,
} from "./app-settings";
import { MemoryAppSettingsStore } from "./test-support/memory-app-settings";
import { ElectronAppSettingsStore } from "./electron-app-settings";
import { PreferencesAppSettingsStore } from "./preferences-app-settings";
import { WebAppSettingsStore } from "./web-app-settings";

const preferences = vi.hoisted(() => new Map<string, string>());
vi.mock("@capacitor/preferences", () => ({
  Preferences: {
    get: async ({ key }: { key: string }) => ({ value: preferences.get(key) ?? null }),
    set: async ({ key, value }: { key: string; value: string }) => { preferences.set(key, value); },
  },
}));

describe("app settings", () => {
  it("migrates local diagnostic preferences without changing an explicit trace budget or arming collection", () => {
    const settings = engineSettingsSchema.parse({
      traceByteBudget: 201_326_592,
      debuggerDefaults: { playFromScene: false, pauseOnPlay: true, recordingActive: true },
    });
    expect(settings.traceByteBudget).toBe(201_326_592);
    expect(settings.debuggerDefaults).toMatchObject({ playFromScene: false, pauseOnPlay: true });
    expect(settings.debuggerDefaults).not.toHaveProperty("recordingActive");
    const bounded = engineSettingsSchema.parse({ debuggerDefaults: {
      profileDurationSeconds: 80, profileByteBudget: 1,
    } });
    expect(bounded.debuggerDefaults.profileDurationSeconds).toBe(60);
    expect(bounded.debuggerDefaults.profileByteBudget).toBe(4 * 1024 * 1024);
    expect(engineSettingsSchema.safeParse({ debuggerDefaults: { profileDurationSeconds: NaN } }).success).toBe(false);
  });
  it("rounds Accessibility values to their steps and clamps them to their ranges", () => {
    const defaults = engineSettingsSchema.parse({});
    expect(defaults).toMatchObject({
      touchTargetScale: 1, textSizePercent: 100, reduceMotion: "system", holdTimeMs: 500,
      doubleTapTimeMs: 350, numberSnapStrength: 2, graphPinScale: 1, graphPinTypeLetters: false,
      graphSnapNodes: false, graphSnapGridSize: 32, viewportZoomButtons: false,
      // Auto-Correct on leaves text fields to the platform's own behaviour.
      textAutoCorrect: true,
    });
    expect(engineSettingsSchema.parse({
      touchTargetScale: 1.4, textSizePercent: 133, holdTimeMs: 820, doubleTapTimeMs: 370,
      numberSnapStrength: 2.6, graphPinScale: 1.46, graphSnapGridSize: 7.6,
    })).toMatchObject({
      touchTargetScale: 1.5, textSizePercent: 130, holdTimeMs: 800, doubleTapTimeMs: 350,
      numberSnapStrength: 3, graphPinScale: 1.5, graphSnapGridSize: 8,
    });
    expect(engineSettingsSchema.parse({
      touchTargetScale: 9, textSizePercent: 10, holdTimeMs: 50, doubleTapTimeMs: 5000,
      numberSnapStrength: -1, graphPinScale: 7, reduceMotion: "sometimes", graphSnapGridSize: 0,
    })).toMatchObject({
      touchTargetScale: 2, textSizePercent: 50, holdTimeMs: 300, doubleTapTimeMs: 1000,
      numberSnapStrength: 0, graphPinScale: 2, reduceMotion: "system", graphSnapGridSize: 1,
    });
  });
  it("keeps Cut Links on by default and reads an unknown mode as the default", () => {
    expect(engineSettingsSchema.parse({}).graphCutToolMode).toBe("toggle");
    expect(engineSettingsSchema.parse({ graphCutToolMode: "oneShot" }).graphCutToolMode).toBe("oneShot");
    expect(engineSettingsSchema.parse({ graphCutToolMode: "sometimes" }).graphCutToolMode).toBe("toggle");
  });
  it("keeps inline pin editing enabled for existing devices and persists the local lock", async () => {
    localStorage.setItem("haptic:engine-settings", JSON.stringify({ graphDefaultZoom: 0.75 }));
    const store = new WebAppSettingsStore();
    expect((await store.load()).readOnlyPinDefaults).toBe(false);
    await store.update((settings) => { settings.readOnlyPinDefaults = true; });
    expect(await new WebAppSettingsStore().load()).toMatchObject({
      readOnlyPinDefaults: true, graphDefaultZoom: 0.75,
    });
    await new WebAppSettingsStore().update((settings) => { settings.readOnlyPinDefaults = false; });
    expect((await store.load()).readOnlyPinDefaults).toBe(false);
  });

  it("shows the Play toolbar until a device hides it", () => {
    expect(defaultEngineSettings().debuggerDefaults.playToolbar).toBe(true);
    expect(engineSettingsSchema.parse({ debuggerDefaults: { pauseOnPlay: true } }).debuggerDefaults.playToolbar).toBe(true);
    expect(engineSettingsSchema.parse({ debuggerDefaults: { playToolbar: false } }).debuggerDefaults.playToolbar).toBe(false);
  });

  it("opens the debug tools over the whole screen and Stats as the plain frame rate until it is told otherwise, and replaces a height it cannot read", () => {
    const tools = (debuggerDefaults: object) => {
      const { toolsFullScreen, toolsHeight, statsExpanded } = engineSettingsSchema.parse({ debuggerDefaults }).debuggerDefaults;
      return { toolsFullScreen, toolsHeight, statsExpanded };
    };
    expect(tools({})).toEqual({ toolsFullScreen: true, toolsHeight: 0.5, statsExpanded: false });
    const left = { toolsFullScreen: false, toolsHeight: 0.7, statsExpanded: true };
    expect(tools(left)).toEqual(left);
    expect(tools({ toolsHeight: 4 }).toolsHeight).toBe(0.5);
  });

  it("adds the trace budget when loading legacy preferences without losing existing settings", async () => {
    localStorage.setItem("haptic:engine-settings", JSON.stringify({
      undoHistoryLength: 75,
      debuggerDefaults: { playFromScene: false },
    }));
    const settings = await new WebAppSettingsStore().load();
    expect(settings.traceByteBudget).toBe(134_217_728);
    expect(settings.undoByteBudget).toBe(16_777_216);
    expect(settings.undoHistoryLength).toBe(75);
    expect(settings.debuggerDefaults.playFromScene).toBe(false);
  });

  it("keeps the newest thousand linked Scale keys and drops unreadable lists", () => {
    expect(engineSettingsSchema.parse({}).linkedScaleKeys).toEqual([]);
    const keys = Array.from({ length: 1001 }, (_, index) => `actor:${index}`);
    const kept = engineSettingsSchema.parse({ linkedScaleKeys: keys }).linkedScaleKeys;
    expect(kept).toHaveLength(1000);
    expect(kept[0]).toBe("actor:1");
    expect(kept.at(-1)).toBe("actor:1000");
    expect(engineSettingsSchema.parse({ linkedScaleKeys: [1, 2] }).linkedScaleKeys).toEqual([]);
  });

  it.each(["sceneRecentPlaceActors", "sceneLayerRecentPlaceActors", "sceneLayerRecentComponents"] as const)(
    "starts %s empty, keeps its six newest entries and drops an unreadable list",
    (key) => {
      expect(engineSettingsSchema.parse({})[key]).toEqual([]);
      const ids = ["a", "b", "c", "d", "e", "f", "g"];
      expect(engineSettingsSchema.parse({ [key]: ids })[key]).toEqual(ids.slice(0, 6));
      expect(engineSettingsSchema.parse({ [key]: "a" })[key]).toEqual([]);
    },
  );

  it("starts every Settings sub-category open and drops unreadable collapsed lists", () => {
    expect(engineSettingsSchema.parse({}).collapsedSettingsSections).toEqual([]);
    expect(
      engineSettingsSchema.parse({ collapsedSettingsSections: ["project:rendering:shadows"] }).collapsedSettingsSections,
    ).toEqual(["project:rendering:shadows"]);
    expect(engineSettingsSchema.parse({ collapsedSettingsSections: "shadows" }).collapsedSettingsSections).toEqual([]);
  });

  it("turns Auto-Save on every two minutes by default and keeps the interval to whole minutes from 1 to 60", () => {
    expect(engineSettingsSchema.parse({})).toMatchObject({ autoSave: true, autoSaveIntervalMinutes: 2 });
    // Off is kept, with the interval it returns to when turned on again.
    expect(engineSettingsSchema.parse({ autoSave: false, autoSaveIntervalMinutes: 5 })).toMatchObject({ autoSave: false, autoSaveIntervalMinutes: 5 });
    expect(engineSettingsSchema.parse({ autoSave: "no" }).autoSave).toBe(true);
    for (const [stored, expected] of [
      [0, 2], [-1, 2], [Number.NaN, 2], [Infinity, 2], ["5", 2], [null, 2],
      [0.2, 1], [1, 1], [2.5, 3], [60, 60], [120, 60],
    ] as const) {
      expect(engineSettingsSchema.parse({ autoSaveIntervalMinutes: stored }).autoSaveIntervalMinutes, String(stored)).toBe(expected);
    }
  });

  it("keeps Auto-Save through a save and load, and an update leaves the other settings alone", async () => {
    localStorage.clear();
    const store = new WebAppSettingsStore();
    await store.save(engineSettingsSchema.parse({ ...defaultEngineSettings(), undoHistoryLength: 75 }));
    await store.update((settings) => {
      settings.autoSave = false;
      settings.autoSaveIntervalMinutes = 15;
    });
    const loaded = await new WebAppSettingsStore().load();
    expect(loaded).toMatchObject({ autoSave: false, autoSaveIntervalMinutes: 15, undoHistoryLength: 75 });
  });

  it("keeps ten traces by default and between one and fifty", () => {
    expect(engineSettingsSchema.parse({}).tracesKept).toBe(10);
    expect(engineSettingsSchema.parse({ tracesKept: 0 }).tracesKept).toBe(1);
    expect(engineSettingsSchema.parse({ tracesKept: 500 }).tracesKept).toBe(50);
    expect(engineSettingsSchema.parse({ tracesKept: 3.6 }).tracesKept).toBe(4);
    expect(engineSettingsSchema.safeParse({ tracesKept: "10" }).success).toBe(false);
  });

  it("bounds trace memory and rejects non-finite or non-numeric budgets", () => {
    expect(engineSettingsSchema.parse({ traceByteBudget: 0 }).traceByteBudget).toBe(1_048_576);
    expect(engineSettingsSchema.parse({ traceByteBudget: 2_147_483_648 }).traceByteBudget).toBe(268_435_456);
    expect(engineSettingsSchema.parse({ traceByteBudget: 2_000_000.4 }).traceByteBudget).toBe(2_000_000);
    for (const traceByteBudget of [NaN, Infinity, "128", null]) {
      expect(engineSettingsSchema.safeParse({ traceByteBudget }).success).toBe(false);
    }
  });

  it("defaults the Drop distance to 10 km and rejects invalid limits", () => {
    expect(engineSettingsSchema.parse({}).viewportDropDistance).toBe(1_000_000);
    for (const viewportDropDistance of [0, -1, Infinity, NaN]) {
      expect(engineSettingsSchema.safeParse({ viewportDropDistance }).success).toBe(false);
    }
  });
  it("round-trips recent project badges without their pictures and tolerates recents without badges", async () => {
    const store = new MemoryAppSettingsStore();
    await store.update((settings) => {
      settings.recents = [
        {
          id: "new", name: "New", tier: "opfs", lastOpenedAt: "2026-09-09",
          appearance: { icon: "rocket", color: "lilac", coverFile: "cover.png", image: "data:image/png;base64,AAAA" },
          sourceControl: true,
        },
        { id: "old", name: "Old", tier: "documents", lastOpenedAt: "2026-09-08" },
      ];
    });
    const loaded = await store.load();
    // The picture lives in derived storage; settings keep only which cover file it came from.
    expect(loaded.recents[0]?.appearance).toEqual({ icon: "rocket", color: "lilac", coverFile: "cover.png" });
    expect(loaded.recents[1]?.appearance).toBeUndefined();
    expect(loaded.recents.map((recent) => recent.sourceControl)).toEqual([true, undefined]);
  });

  it("drops malformed recent badge images without discarding project recents", () => {
    const settings = engineSettingsSchema.parse({
      recents: [{
        id: "game", name: "Game", tier: "opfs", lastOpenedAt: "2026-09-09",
        appearance: { icon: "box", color: "mint", image: "https://example.com/image.png" },
      }],
    });
    expect(settings.recents[0]?.appearance).toEqual({ icon: "box", color: "mint" });
  });

  it.each([
    ["an empty object", {}, {}],
    [
      "partial debugger defaults",
      { debuggerDefaults: { previewBuild: true } },
      { debuggerDefaults: { previewBuild: true } },
    ],
    [
      "a partial focus keep-list",
      { focusKeepPanels: { scene: ["viewport", "scene-outliner"], graph: ["graph", "inspector"] } },
      { focusKeepPanels: { scene: ["viewport", "scene-outliner"], graph: ["graph", "inspector"] } },
    ],
  ])("fills missing keys from defaults when saved JSON is %s", (_label, saved, kept) => {
    const defaults = defaultEngineSettings();
    const keptRecord = kept as Record<string, Record<string, unknown>>;
    const expected = { ...defaults } as Record<string, unknown>;
    for (const [key, value] of Object.entries(keptRecord))
      expected[key] = { ...(defaults as Record<string, unknown>)[key] as object, ...value };
    expect(engineSettingsSchema.parse(saved)).toEqual(expected);
  });

  it("clamps model import default scale to a positive finite number", () => {
    expect(
      engineSettingsSchema.parse({ modelImportDefaultScale: 0 })
        .modelImportDefaultScale,
    ).toBeGreaterThan(0);
    expect(
      engineSettingsSchema.parse({ modelImportDefaultScale: -4 })
        .modelImportDefaultScale,
    ).toBeGreaterThan(0);
  });

  it("keeps an HDR import face size of 128, 256 or 512 and reads anything else as 256", () => {
    expect(defaultEngineSettings().hdrImportFaceSize).toBe(256);
    expect(engineSettingsSchema.parse({ hdrImportFaceSize: 512 }).hdrImportFaceSize).toBe(512);
    expect(engineSettingsSchema.parse({ hdrImportFaceSize: 1024 }).hdrImportFaceSize).toBe(256);
    expect(engineSettingsSchema.parse({ hdrImportFaceSize: "128" }).hdrImportFaceSize).toBe(256);
  });

  it("creates Local projects until a Remote one is created, and reads an unknown Hosting choice as Local", () => {
    expect(defaultEngineSettings().newProjectHosting).toEqual({ hosting: "local", origin: "" });
    expect(engineSettingsSchema.parse({ newProjectHosting: { hosting: "remote", origin: "https://gitlab.com" } }).newProjectHosting)
      .toEqual({ hosting: "remote", origin: "https://gitlab.com" });
    // A later choice (Cloud) this build does not know falls back to Local, keeping the host.
    expect(engineSettingsSchema.parse({ newProjectHosting: { hosting: "cloud", origin: "https://github.com" } }).newProjectHosting)
      .toEqual({ hosting: "local", origin: "https://github.com" });
    expect(engineSettingsSchema.parse({ newProjectHosting: "remote" }).newProjectHosting).toEqual({ hosting: "local", origin: "" });
  });

  it("stacks new 2D actors nowhere by default and reads an unknown host choice as disabled", () => {
    expect(defaultEngineSettings().viewportStackNewActors2D).toBe("disabled");
    expect(engineSettingsSchema.parse({ viewportStackNewActors2D: "both" }).viewportStackNewActors2D).toBe("both");
    expect(engineSettingsSchema.parse({ viewportStackNewActors2D: "layers" }).viewportStackNewActors2D).toBe("disabled");
  });

  it("loops particle previews by default and keeps the saved choice", async () => {
    expect(defaultEngineSettings().particlePreviewLoop).toBe(true);
    localStorage.clear();
    await new WebAppSettingsStore().update((settings) => {
      settings.particlePreviewLoop = false;
    });
    expect((await new WebAppSettingsStore().load()).particlePreviewLoop).toBe(false);
  });
  it("shows the Joystick and disables it in 2D views by default, and keeps saved choices", async () => {
    expect(defaultEngineSettings().viewportJoystickEnabled).toBe(true);
    expect(defaultEngineSettings().viewportDisableJoystickIn2D).toBe(true);
    localStorage.clear();
    await new WebAppSettingsStore().update((settings) => {
      settings.viewportJoystickEnabled = false;
      settings.viewportDisableJoystickIn2D = false;
    });
    const loaded = await new WebAppSettingsStore().load();
    expect([loaded.viewportJoystickEnabled, loaded.viewportDisableJoystickIn2D]).toEqual([false, false]);
  });

  it("clamps audio PCM ceiling and max voices", () => {
    expect(engineSettingsSchema.parse({ audioByteCeiling: 1 }).audioByteCeiling).toBe(
      32 * 1024 * 1024,
    );
    expect(
      engineSettingsSchema.parse({ audioByteCeiling: 9 * 1024 * 1024 * 1024 })
        .audioByteCeiling,
    ).toBe(2 * 1024 * 1024 * 1024);
    expect(engineSettingsSchema.parse({ audioMaxVoices: 1 }).audioMaxVoices).toBe(8);
    expect(engineSettingsSchema.parse({ audioMaxVoices: 400 }).audioMaxVoices).toBe(
      128,
    );
  });

  it("persists independent grid and movement snap values", () => {
    const settings = engineSettingsSchema.parse({ viewportGridSize: 400 });
    // Unset, the move snap is a metre (100 units), like a Scene's.
    expect(settings.viewportSnapTranslate).toBe(100);
    const reopened = engineSettingsSchema.parse(JSON.parse(JSON.stringify({
      ...settings, viewportGridSize: 8, viewportSnapTranslate: 0.5,
    })));
    expect([reopened.viewportGridSize, reopened.viewportSnapTranslate]).toEqual([8, 0.5]);
    for (const value of [0, -1, Infinity, NaN])
      expect(engineSettingsSchema.safeParse({ viewportSnapTranslate: value }).success).toBe(false);
  });

  it("clamps graph default zoom to 0.1–1.5", () => {
    expect(engineSettingsSchema.parse({ graphDefaultZoom: 0.05 }).graphDefaultZoom).toBe(
      0.1,
    );
    expect(engineSettingsSchema.parse({ graphDefaultZoom: 3 }).graphDefaultZoom).toBe(
      1.5,
    );
  });

  it("bounds undo history length, the Undo memory limit, and the viewport and camera preview frame rates", () => {
    expect(engineSettingsSchema.parse({}).cameraPreviewFrameRate).toBe(30);
    const high = engineSettingsSchema.parse({ undoHistoryLength: 1e9, undoByteBudget: 1e12, viewportFrameCap: 1000, cameraPreviewFrameRate: 1000 });
    expect(high.undoHistoryLength).toBe(1000);
    expect(high.undoByteBudget).toBe(1_073_741_824);
    expect(high.viewportFrameCap).toBe(240);
    expect(high.cameraPreviewFrameRate).toBe(60);
    const low = engineSettingsSchema.parse({ undoHistoryLength: 2.6, undoByteBudget: 0, viewportFrameCap: 0, cameraPreviewFrameRate: 0 });
    expect(low.undoHistoryLength).toBe(3);
    expect(low.undoByteBudget).toBe(1_048_576);
    expect(low.viewportFrameCap).toBe(10);
    expect(low.cameraPreviewFrameRate).toBe(1);
    expect(engineSettingsSchema.safeParse({ undoByteBudget: "16" }).success).toBe(false);
  });

  it("starts the selection warm-up uncapped, with a limit of 10 MB that is never below 0", () => {
    const limit = (value?: unknown) => engineSettingsSchema.parse(value === undefined ? {} : { selectionWarmUpLimitMb: value }).selectionWarmUpLimitMb;
    expect(engineSettingsSchema.parse({}).selectionWarmUpUncapped).toBe(true);
    expect([limit(), limit("40"), limit(-1), limit(0), limit(2.5)]).toEqual([10, 10, 0, 0, 2.5]);
  });

  it("leaves each rendering override unset, following Scalability, until it has a value of its own", () => {
    const overrides = ({ editorResolutionScale, editorPostProcessing, editorTextureByteBudget }: EngineSettings) => [editorResolutionScale, editorPostProcessing, editorTextureByteBudget];
    expect(overrides(defaultEngineSettings())).toEqual([undefined, undefined, undefined]);
    expect(overrides(engineSettingsSchema.parse({ editorPostProcessing: false }))).toEqual([undefined, false, undefined]);
    expect(overrides(engineSettingsSchema.parse({ editorResolutionScale: 4, editorPostProcessing: true, editorTextureByteBudget: 1e12 }))).toEqual([1, true, 1e12]);
    expect(overrides(engineSettingsSchema.parse({ editorResolutionScale: 0, editorTextureByteBudget: 0 }))).toEqual([0.25, undefined, 1024 ** 2]);
  });

  it("keeps keybind overrides and drops a malformed map without losing other settings", () => {
    const parsed = engineSettingsSchema.parse({
      keybinds: { "editor.saveAll": ["Mod+Shift+S"], "edit.delete": [] },
    });
    expect(parsed.keybinds).toEqual({
      "editor.saveAll": ["Mod+Shift+S"],
      "edit.delete": [],
    });
    const recovered = engineSettingsSchema.parse({
      undoHistoryLength: 12,
      keybinds: { "editor.saveAll": "Mod+S" },
    });
    expect(recovered.keybinds).toEqual({});
    expect(recovered.undoHistoryLength).toBe(12);
  });

  it("drops malformed custom themes one by one and keeps valid colors", () => {
    const parsed = engineSettingsSchema.parse({
      editorTheme: "custom-a",
      customEditorThemes: [
        { id: "custom-a", name: "Night", colors: { card: "#ABCDEF", border: "red" } },
        { id: "", name: "No Id", colors: {} },
        "nonsense",
      ],
    });
    expect(parsed.editorTheme).toBe("custom-a");
    expect(parsed.customEditorThemes).toEqual([
      { id: "custom-a", name: "Night", colors: { card: "#abcdef" } },
    ]);
    expect(engineSettingsSchema.parse({ editorTheme: 4, customEditorThemes: {} })).toMatchObject({
      editorTheme: "default",
      customEditorThemes: [],
    });
  });

  it("accepts optional createdAt on recents", () => {
    const parsed = engineSettingsSchema.parse({
      recents: [
        {
          id: "opfs:Game.hproject",
          name: "Game.hproject",
          tier: "opfs",
          lastOpenedAt: "2026-08-18T12:00:00.000Z",
          createdAt: "2026-03-15T12:00:00.000Z",
        },
      ],
    });
    expect(parsed.recents[0]?.createdAt).toBe("2026-03-15T12:00:00.000Z");
  });

  it("starts this device's Scalability at Medium in every group and keeps a saved choice through save and load", async () => {
    const medium = normalizeScalabilitySettings(undefined);
    expect(defaultEngineSettings().scalability).toEqual(medium);
    expect(engineSettingsSchema.parse({ scalability: "broken" }).scalability).toEqual(medium);
    expect(QUALITY_GROUPS.map((group) => qualityGroupLabel(resolveRenderingQuality(medium), group)))
      .toEqual(QUALITY_GROUPS.map(() => "medium"));
    const low = applyScalabilityPatch(medium, qualityPresetPatch("low"));
    const store = new MemoryAppSettingsStore();
    await store.save(engineSettingsSchema.parse({ ...defaultEngineSettings(), scalability: low }));
    const loaded = await store.load();
    expect(loaded.scalability).toEqual(low);
    expect(engineSettingsSchema.parse(JSON.parse(JSON.stringify(loaded))).scalability).toEqual(low);
  });

  it("round-trips through the memory store", async () => {
    const store = new MemoryAppSettingsStore();
    const next = engineSettingsSchema.parse({
      ...defaultEngineSettings(),
      undoHistoryLength: 100,
      recents: [
        {
          id: "documents:Demo.hproject",
          name: "Demo.hproject",
          tier: "documents",
          lastOpenedAt: "2026-01-01T00:00:00.000Z",
        },
      ],
    });
    await store.save(next);
    expect(await store.load()).toEqual(next);
  });

  it("keeps loading settings saved with retired keys", () => {
    const parsed = engineSettingsSchema.parse({
      templatesFolder: "/Templates",
      defaultProjectLocation: "/Projects",
      undoHistoryLength: 100,
      debuggerDefaults: { showFps: true, logLevel: "debug", playFromScene: false },
    });
    expect(parsed.undoHistoryLength).toBe(100);
    expect(parsed.debuggerDefaults.playFromScene).toBe(false);
  });

  it("serializes debugger, viewport, appearance, and recent updates", async () => {
    localStorage.clear();
    const stores = Array.from({ length: 4 }, () => new WebAppSettingsStore());
    await Promise.all([
      stores[0]!.update((settings) => {
        settings.debuggerDefaults.playFromScene = false;
      }),
      stores[1]!.update((settings) => {
        settings.viewportFlySpeed = 18;
        settings.viewportGridSize = 2;
        settings.viewportSnapRotateDeg = 45;
        settings.viewportSnapScale = 0.5;
      }),
      stores[2]!.update((settings) => {
        settings.appearance.theme = "dark";
      }),
      stores[3]!.update((settings) => {
        settings.recents.unshift({
          id: "opfs:Concurrent.hproject",
          name: "Concurrent.hproject",
          tier: "opfs",
          lastOpenedAt: "2026-09-04T00:00:00.000Z",
        });
      }),
    ]);
    const settings = await new WebAppSettingsStore().load();
    expect(settings.debuggerDefaults.playFromScene).toBe(false);
    expect([settings.viewportFlySpeed, settings.viewportGridSize]).toEqual([
      18, 2,
    ]);
    expect(settings.viewportSnapRotateDeg).toBe(45);
    expect(settings.viewportSnapScale).toBe(0.5);
    expect(settings.appearance.theme).toBe("dark");
    expect(settings.recents[0]?.id).toBe("opfs:Concurrent.hproject");
  });

  it("emits persisted settings after update", async () => {
    localStorage.clear();
    const listener = vi.fn();
    window.addEventListener("haptic:engine-settings", listener);
    const persisted = await new WebAppSettingsStore().update((settings) => {
      settings.appearance.theme = "light";
    });
    expect((listener.mock.calls[0]?.[0] as CustomEvent).detail).toEqual({
      ...persisted,
      theme: "light",
    });
    window.removeEventListener("haptic:engine-settings", listener);
  });

  it("persists through the web store", async () => {
    localStorage.clear();
    const store = new WebAppSettingsStore();
    const settings = defaultEngineSettings();
    expect(settings.viewportIdleHalfRate).toBe(true);
    expect(settings.dropEditorWorldDuringPlay).toBe(false);
    settings.viewportFrameCap = 30;
    settings.viewportIdleHalfRate = false;
    settings.dropEditorWorldDuringPlay = true;
    settings.graphDefaultZoom = 0.8;
    settings.viewportDropDistance = 25_000.5;
    settings.traceByteBudget = 201_326_592;
    await store.save(settings);
    const reloaded = new WebAppSettingsStore();
    expect((await reloaded.load()).viewportFrameCap).toBe(30);
    expect((await reloaded.load()).viewportIdleHalfRate).toBe(false);
    expect((await reloaded.load()).dropEditorWorldDuringPlay).toBe(true);
    expect((await reloaded.load()).graphDefaultZoom).toBe(0.8);
    expect((await reloaded.load()).viewportDropDistance).toBe(25_000.5);
    expect((await reloaded.load()).traceByteBudget).toBe(201_326_592);
  });

  it("builds the next update on a save localStorage refused, not the older stored copy", async () => {
    localStorage.setItem("haptic:engine-settings", JSON.stringify({ viewportFrameCap: 60 }));
    const store = new WebAppSettingsStore();
    const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("quota", "QuotaExceededError");
    });
    try {
      await store.update((settings) => { settings.viewportFrameCap = 30; });
      const next = await store.update((settings) => { settings.undoHistoryLength = 75; });
      expect([next.viewportFrameCap, next.undoHistoryLength]).toEqual([30, 75]);
      expect((await store.load()).viewportFrameCap).toBe(30);
    } finally {
      setItem.mockRestore();
    }
  });

  it("builds the next update on the last saved settings when a later localStorage read fails", async () => {
    localStorage.clear();
    const store = new WebAppSettingsStore();
    await store.update((settings) => { settings.viewportFrameCap = 60; });
    const getItem = vi.spyOn(Storage.prototype, "getItem").mockImplementationOnce(() => {
      throw new DOMException("denied", "SecurityError");
    });
    try {
      const next = await store.update((settings) => { settings.undoHistoryLength = 75; });
      expect([next.viewportFrameCap, next.undoHistoryLength]).toEqual([60, 75]);
    } finally {
      getItem.mockRestore();
    }
  });

  it("falls back to defaults when localStorage holds invalid JSON", async () => {
    localStorage.setItem("haptic:engine-settings", "{not-json");
    const store = new WebAppSettingsStore();
    expect((await store.load()).undoHistoryLength).toBe(50);
  });
});

describe("stored app settings", () => {
  const KEY = "haptic:engine-settings";
  let electronFile: string | null = null;
  const stores = {
    web: { create: () => new WebAppSettingsStore(), read: () => localStorage.getItem(KEY), write: (json: string) => localStorage.setItem(KEY, json) },
    preferences: { create: () => new PreferencesAppSettingsStore(), read: () => preferences.get(KEY) ?? null, write: (json: string) => void preferences.set(KEY, json) },
    electron: {
      create: () => new ElectronAppSettingsStore({
        readSettings: async () => electronFile,
        writeSettings: async (json) => { electronFile = json; },
      }),
      read: () => electronFile,
      write: (json: string) => { electronFile = json; },
    },
  };
  beforeEach(() => {
    localStorage.clear();
    preferences.clear();
    electronFile = null;
  });

  describe.each(Object.entries(stores))("%s", (_name, { create, read, write }) => {
    it("keeps the saved setting and gives the rest the defaults of the build that loads them", async () => {
      await create().update((settings) => { settings.debugMode = true; });
      expect(JSON.parse(read()!)).toEqual({ debugMode: true });
      const loaded = await create().load();
      expect(loaded.debugMode).toBe(true);
      expect(loaded.scalability.quality.geometry.preset).toBe("medium");
    });

    it("removes a setting assigned undefined and reports its default", async () => {
      write(JSON.stringify({ viewportFlySpeed: 8, compactMode: true, undoHistoryLength: 75 }));
      const changed = vi.fn();
      window.addEventListener(KEY, changed);
      const next = await create().update((settings) => { Object.assign(settings, { viewportFlySpeed: undefined, compactMode: undefined }); });
      window.removeEventListener(KEY, changed);
      expect(JSON.parse(read()!)).toEqual({ undoHistoryLength: 75 });
      expect([next.viewportFlySpeed, next.undoHistoryLength]).toEqual([800, 75]);
      // A listener merges the event over what it holds, so a removed optional setting must be in it.
      const { detail } = changed.mock.calls[0]![0] as CustomEvent<Record<string, unknown>>;
      expect("compactMode" in detail && detail.compactMode === undefined).toBe(true);
    });

    it("keeps a value set on purpose that equals the default", async () => {
      await create().update((settings) => { settings.viewportFlySpeed = 800; });
      await create().update((settings) => { settings.undoHistoryLength = 75; });
      expect(JSON.parse(read()!)).toEqual({ viewportFlySpeed: 800, undoHistoryLength: 75 });
    });

    it("stores a setting edited in place", async () => {
      await create().update((settings) => {
        settings.seenReleaseVersions.push("1.2.3");
        settings.debuggerDefaults.pauseOnPlay = true;
      });
      const stored = JSON.parse(read()!) as Record<string, unknown>;
      expect(Object.keys(stored).sort()).toEqual(["debuggerDefaults", "seenReleaseVersions"]);
      expect(stored.seenReleaseVersions).toEqual(["1.2.3"]);
      expect((await create().load()).debuggerDefaults.pauseOnPlay).toBe(true);
    });

    it("stores only the changed fields of the Debugger defaults and the Focus lists, and forgets a field assigned undefined", async () => {
      await create().update((settings) => {
        settings.debuggerDefaults = { ...settings.debuggerDefaults, pauseOnPlay: true, profileDurationSeconds: 20 };
        settings.focusKeepPanels = { ...settings.focusKeepPanels, scene: ["viewport", "inspector"] };
      });
      expect(JSON.parse(read()!)).toEqual({
        debuggerDefaults: { pauseOnPlay: true, profileDurationSeconds: 20 },
        focusKeepPanels: { scene: ["viewport", "inspector"] },
      });
      // A field changed on purpose stays, also back at its default; Reset assigns undefined.
      await create().update((settings) => { settings.debuggerDefaults.pauseOnPlay = false; });
      const next = await create().update((settings) => {
        Object.assign(settings, {
          debuggerDefaults: { ...settings.debuggerDefaults, profileDurationSeconds: undefined },
          focusKeepPanels: { ...settings.focusKeepPanels, scene: undefined },
        });
      });
      expect(JSON.parse(read()!)).toEqual({ debuggerDefaults: { pauseOnPlay: false } });
      expect(next.debuggerDefaults.profileDurationSeconds).toBe(10);
      expect(next.focusKeepPanels.scene).toEqual(["viewport"]);
    });

    it("stores a Scalability group as its level, and a Custom one as its level and its own values", async () => {
      await create().update((settings) => {
        settings.scalability = applyScalabilityPatch(settings.scalability, qualityPresetPatch("low", "water"));
      });
      expect(JSON.parse(read()!)).toEqual({ scalability: { quality: { water: { profile: "low", preset: "low" } } } });
      const next = await create().update((settings) => {
        settings.scalability = applyScalabilityPatch(settings.scalability, {
          ...qualitySettingPatch("textures", { anisotropy: 2 }),
          ...qualitySettingPatch("shadows", { cascades: 2 }),
        });
      });
      expect(JSON.parse(read()!)).toEqual({ scalability: {
        quality: {
          water: { profile: "low", preset: "low" },
          textures: { profile: "medium", preset: "custom", anisotropy: 2 },
        },
        shadows: { profile: "medium", preset: "custom", cascades: 2 },
      } });
      expect((await create().load()).scalability).toEqual(next.scalability);
      expect(next.scalability.quality.textures).toEqual({ ...RENDER_QUALITY_PROFILES.medium.textures, profile: "medium", preset: "custom", anisotropy: 2 });
      // Reset forgets a group; the others stay.
      await create().update((settings) => {
        const { quality } = settings.scalability;
        Object.assign(settings.scalability, { quality: { ...quality, water: undefined, textures: undefined }, shadows: settings.scalability.shadows });
      });
      expect(JSON.parse(read()!)).toEqual({ scalability: { shadows: { profile: "medium", preset: "custom", cascades: 2 } } });
    });

    it("gives an untouched Scalability group the default and a Custom group's other fields its level", async () => {
      write(JSON.stringify({ scalability: { quality: { geometry: { profile: "ultra", preset: "custom", autoLod: false } } } }));
      const { quality, shadows } = (await create().load()).scalability;
      expect(quality.geometry).toMatchObject({ autoLod: false, lodDistanceScale: RENDER_QUALITY_PROFILES.ultra.geometry.lodDistanceScale, preset: "custom" });
      expect([quality.water.preset, shadows.preset]).toEqual(["medium", "medium"]);
    });
  });
});
