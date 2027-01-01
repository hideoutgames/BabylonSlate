import { createHash } from "node:crypto";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import {
  applyScalabilityPatch,
  createActor,
  createDefaultScene,
  createDefaultSceneLayer,
  DEFAULT_RENDER_EFFECTS,
  DEFAULT_RENDER_PROJECT_SETTINGS,
  defaultScalabilitySettings,
  normalizeCelShadingSettings,
  normalizePixelArtSettings,
  normalizeShadowSettings,
  normalizeRenderingQuality,
  normalizeFocusNavigationSettings,
  normalizeRenderProjectSettings,
  normalizeRenderSettings,
  QUALITY_GROUPS,
  qualityGroupLabel,
  qualityPresetPatch,
  resolveAntiAliasingMode,
  resolveRenderingQuality,
  resolveRenderSettings,
} from "@haptic/core";
import { exportGame, zipFileMap, parseGameManifest } from "./export-game";
import { unzipExport } from "./test-support/unzip-export";
import { GAME_MANIFEST_FILE } from "./constants";
import { COMPLEX_COLLISION_EXPORT_TYPE } from "./complex-collision";
import { appIconImages } from "./test-support/app-icon-images";

function stubPlayer(): Map<string, Uint8Array> {
  const html = `<!doctype html><html><body>
<canvas id="game"></canvas>
<script type="module" src="./player.js"></script>
</body></html>`;
  return new Map([
    ["index.html", new TextEncoder().encode(html)],
    ["player.js", new TextEncoder().encode("console.log('player')")],
  ]);
}

describe("exportGame", () => {
  it("titles the page with the Display Name, else the project, and ships the App Icon as its favicon only when one is set", async () => {
    const playerFiles = new Map([["index.html", new TextEncoder().encode("<html><head><title>Game</title></head><body></body></html>")]]);
    const options = { platform: "web" as const, bundleDebugger: false, startupSceneGuid: "scene-1", scripts: [], assets: [], playerFiles,
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS), project: { name: "Orbit Workshop", version: "1.0.0", buildNumber: 1 } };
    const plain = await exportGame(options);
    if (!plain.ok) throw new Error(plain.error);
    expect(new TextDecoder().decode(plain.value.files.get("index.html"))).toBe("<html><head><title>Orbit Workshop</title></head><body></body></html>");
    const named = await exportGame({ ...options, displayName: "Orbit" });
    if (!named.ok) throw new Error(named.error);
    expect(new TextDecoder().decode(named.value.files.get("index.html"))).toContain("<title>Orbit</title>");
    // Get Project Name still reads the project's own name.
    expect(JSON.parse(new TextDecoder().decode(named.value.files.get("game.json"))).project.name).toBe("Orbit Workshop");
    expect(plain.value.files.has("icon.png")).toBe(false);
    expect(plain.value.appIcon).toBeUndefined();

    const appIcon = appIconImages();
    const iconic = await exportGame({ ...options, appIcon });
    if (!iconic.ok) throw new Error(iconic.error);
    expect(new TextDecoder().decode(iconic.value.files.get("index.html")))
      .toBe(`<html><head><title>Orbit Workshop</title>  <link rel="icon" type="image/png" href="./icon.png?v=${iconic.value.manifest.buildId}" />\n</head><body></body></html>`);
    expect(iconic.value.files.get("icon.png")).toBe(appIcon.get(256));
    // Native packages read every size from the artifact.
    expect(iconic.value.appIcon).toBe(appIcon);
  });
  it("excludes Preview diagnostics from ordinary exports even when debugging is enabled", async () => {
    const playerFiles = stubPlayer();
    playerFiles.set("player-preview-diagnostics.js", new TextEncoder().encode("export const previewOnly = true"));
    const options = { platform: "web" as const, bundleDebugger: true, startupSceneGuid: "scene-1", scripts: [], assets: [], playerFiles,
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS) };
    const ordinary = await exportGame(options);
    if (!ordinary.ok) throw new Error(ordinary.error);
    expect(ordinary.value.files.has("player-preview-diagnostics.js")).toBe(false);
    const preview = await exportGame({ ...options, includePreviewDiagnostics: true });
    if (!preview.ok) throw new Error(preview.error);
    expect(preview.value.files.has("player-preview-diagnostics.js")).toBe(true);
    expect(preview.value.manifest).not.toHaveProperty("includePreviewDiagnostics");
  });
  it("marks enabled project render dependencies as startup systems while deferred assets remain catalog-only", async () => {
    const result = await exportGame({ platform: "web", bundleDebugger: false, startupSceneGuid: "scene", scripts: [],
      renderSettings: normalizeRenderSettings({ ...DEFAULT_RENDER_PROJECT_SETTINGS, effects: { ...DEFAULT_RENDER_EFFECTS, colorGrading: { enabled: true, lutTextureGuid: "lut" } } }),
      assets: [
        { guid: "scene", type: "Scene", sceneGuid: "scene", bytes: new TextEncoder().encode("{}"), requiredDependencies: [], dependencies: ["later"] },
        { guid: "lut", type: "Texture", sceneGuid: "scene", bytes: new Uint8Array([1]) },
        { guid: "later", type: "Texture", sceneGuid: "scene", bytes: new Uint8Array([2]) },
      ],
    });
    if (!result.ok) throw new Error(result.error);
    expect(result.value.manifest.assets.find(asset => asset.guid === "lut")?.startupRequired).toBe(true);
    expect(result.value.manifest.assets.find(asset => asset.guid === "later")?.startupRequired).toBeUndefined();
    expect(result.value.manifest.assets.find(asset => asset.guid === "scene")).toMatchObject({ dependencies: ["later"], requiredDependencies: [] });
  });
  it("makes the project LUT load with the Scene that turns Color Grading on over it, not with one that does not", async () => {
    const scene = (effectsOverrides: object) => new TextEncoder().encode(JSON.stringify({ settings: { effectsOverrides } }));
    const result = await exportGame({ platform: "web", bundleDebugger: false, startupSceneGuid: "plain", scripts: [],
      renderSettings: normalizeRenderSettings({ ...DEFAULT_RENDER_PROJECT_SETTINGS, effects: { ...DEFAULT_RENDER_EFFECTS, colorGrading: { enabled: false, lutTextureGuid: "lut" } } }),
      assets: [
        { guid: "plain", type: "Scene", sceneGuid: "plain", bytes: scene({}), requiredDependencies: [], dependencies: [] },
        { guid: "graded", type: "Scene", sceneGuid: "graded", bytes: scene({ colorGrading: { enabled: true } }), requiredDependencies: [], dependencies: [] },
        { guid: "lut", type: "Texture", sceneGuid: "graded", bytes: new Uint8Array([1]) },
      ],
    });
    if (!result.ok) throw new Error(result.error);
    const entry = (guid: string) => result.value.manifest.assets.find((asset) => asset.guid === guid);
    expect(entry("graded")).toMatchObject({ dependencies: ["lut"], requiredDependencies: ["lut"] });
    expect(entry("plain")).toMatchObject({ requiredDependencies: [] });
    expect(entry("lut")?.startupRequired).toBeUndefined();
  });
  it("records the authored storage path of exported assets but not of generated entries", async () => {
    const result = await exportGame({ platform: "web", bundleDebugger: false, startupSceneGuid: "scene", renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      scripts: [{ assetGuid: "hero", classId: "Hero", source: "export function onTick() {}", anchors: [], entryPoints: [] }],
      assets: [
        { guid: "scene", type: "Scene", sceneGuid: "scene", bytes: new TextEncoder().encode("{}"), assetPath: "assets/Levels/Main.scene.hasset" },
        { guid: "hero", type: "Class", sceneGuid: "scene", name: "Hero", bytes: new TextEncoder().encode("{}"), assetPath: "plugins/Foo/assets/Hero.class.hasset" },
        { guid: "area-emission:tex", type: "AreaEmission", sceneGuid: "scene", bytes: new Uint8Array([1]), encoding: "bytes" },
      ],
    });
    if (!result.ok) throw new Error(result.error);
    const byGuid = new Map(result.value.manifest.assets.map(asset => [asset.guid, asset]));
    expect(byGuid.get("scene")?.assetPath).toBe("assets/Levels/Main.scene.hasset");
    expect(byGuid.get("hero")?.assetPath).toBe("plugins/Foo/assets/Hero.class.hasset");
    // The exported file path stays the file in the game, not the authored path.
    expect(byGuid.get("scene")?.path).toMatch(/^assets\/data-\d+-[0-9a-f]{12}\.bin$/);
    const generated = result.value.manifest.assets.filter(asset => !asset.assetPath);
    expect(generated.map(asset => asset.guid).sort()).toEqual(["area-emission:tex", "script:hero:Hero"]);
    expect(generated.find(asset => asset.guid === "script:hero:Hero")?.ownerGuid).toBe("hero");
  });
  it("preserves focus input selections and normalizes unsafe repeat values through player manifests", async () => {
    const result = await exportGame({ platform: "web", bundleDebugger: false, startupSceneGuid: "scene-1", scripts: [], assets: [], playerFiles: stubPlayer(),
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      focusNavigation: normalizeFocusNavigationSettings({ navigationInputGuid: "menu-axis", activateInputGuid: "accept", wrap: true }),
    });
    if (!result.ok) throw new Error(result.error);
    const json = new TextDecoder().decode(result.value.files.get(GAME_MANIFEST_FILE));
    expect(parseGameManifest(json).focusNavigation).toMatchObject({ navigationInputGuid: "menu-axis", activateInputGuid: "accept", wrap: true });
    const malformed = JSON.parse(json);
    malformed.focusNavigation.repeatInterval = -10;
    expect(parseGameManifest(JSON.stringify(malformed)).focusNavigation?.repeatInterval).toBe(0.02);
  });
  it("writes the Scene Layer post-processing passes and loads their enabled Materials and Textures at startup", async () => {
    const asset = (guid: string, type: string) => ({ guid, type, sceneGuid: "scene-1", encoding: "json" as const, bytes: new TextEncoder().encode("{}"), requiredDependencies: [] });
    const result = await exportGame({ platform: "web", bundleDebugger: false, startupSceneGuid: "scene-1", scripts: [], playerFiles: stubPlayer(),
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      assets: [asset("glow", "Material"), asset("glow-mask", "Texture"), asset("off", "Material"), asset("other", "Material")],
      sceneLayerPostProcessStack: [
        { id: "glow-pass", materialGuid: "glow", enabled: true, parameters: { Mask: { kind: "texture", textureAssetGuid: "glow-mask" } } },
        { id: "off-pass", materialGuid: "off", enabled: false },
      ],
    });
    if (!result.ok) throw new Error(result.error);
    const manifest = parseGameManifest(new TextDecoder().decode(result.value.files.get(GAME_MANIFEST_FILE)));
    expect(manifest.sceneLayerPostProcessStack.map(entry => entry.id)).toEqual(["glow-pass", "off-pass"]);
    const startup = new Map(manifest.assets.map(entry => [entry.guid, entry.startupRequired === true]));
    expect(Object.fromEntries(startup)).toMatchObject({ glow: true, "glow-mask": true, off: false, other: false });
  });
  it("normalizes the complete render contract at export and player read", async () => {
    const authored = {
      ...DEFAULT_RENDER_PROJECT_SETTINGS,
      mode: "cel" as const,
      width: 1366,
      height: 768,
      quality: normalizeRenderingQuality({ textures: { anisotropy: 8 } }),
      shadows: normalizeShadowSettings(undefined),
      editorProfile: "low",
      localQualityOverrides: { resolution: { scale: 0.25 } },
    };
    const result = await exportGame({
      platform: "web",
      bundleDebugger: false, startupSceneGuid: "scene-1",
      renderSettings: authored, playFrameCap: Infinity, scripts: [], assets: [], playerFiles: stubPlayer(),
    });
    if (!result.ok) throw new Error(result.error);
    const json = new TextDecoder().decode(result.value.files.get(GAME_MANIFEST_FILE));
    const restored = parseGameManifest(json);
    // An invalid cap is Automatic, which the player resolves on the device it runs on.
    expect(result.value.manifest.playFrameCap).toBe("automatic");
    expect(restored.playFrameCap).toBe("automatic");
    expect(restored.render).toMatchObject({
      mode: "cel", width: 1366, height: 768,
      quality: { textures: { anisotropy: 8 }, resolution: { scale: 0.85 } },
    });
    expect(restored.render).not.toHaveProperty("editorProfile");
    expect(restored.render).not.toHaveProperty("localQualityOverrides");
    authored.quality.textures.anisotropy = 1;
    expect(result.value.manifest.render.quality?.textures.anisotropy).toBe(8);
    const malformed = JSON.parse(json);
    malformed.render = { width: -1, height: "bad", mode: "cel" };
    expect(parseGameManifest(JSON.stringify(malformed)).render).toMatchObject({
      width: 1920, height: 1080, mode: "cel",
      customResolution: false,
    });
    for (const [value, read] of [["automatic", "automatic"], ["30", "automatic"], [-1, "automatic"], [0, 0], [24, 24]]) {
      malformed.playFrameCap = value;
      expect(parseGameManifest(JSON.stringify(malformed)).playFrameCap).toBe(read);
    }
  });
  it("bakes the Scalability it is given into the manifest as the game's starting values", async () => {
    const packager = applyScalabilityPatch(defaultScalabilitySettings(), qualityPresetPatch("low"));
    const render = resolveRenderSettings({ ...DEFAULT_RENDER_PROJECT_SETTINGS, mode: "cel" }, packager);
    const result = await exportGame({
      platform: "web", bundleDebugger: false, startupSceneGuid: "scene-1",
      renderSettings: render, scripts: [], assets: [], playerFiles: stubPlayer(),
    });
    if (!result.ok) throw new Error(result.error);
    const restored = parseGameManifest(new TextDecoder().decode(result.value.files.get(GAME_MANIFEST_FILE)));
    expect(restored.render).toEqual(render);
    const effective = resolveRenderingQuality(restored.render);
    expect(QUALITY_GROUPS.map((group) => qualityGroupLabel(effective, group))).toEqual(QUALITY_GROUPS.map(() => "low"));
    // A manifest without Scalability (hand-edited) starts at the default, Medium.
    const bare = JSON.parse(new TextDecoder().decode(result.value.files.get(GAME_MANIFEST_FILE)));
    delete bare.render.quality;
    delete bare.render.shadows;
    expect(parseGameManifest(JSON.stringify(bare)).render).toEqual(resolveRenderSettings(restored.render, defaultScalabilitySettings()));
  });
  it("packages the project's Anti-Aliasing Method, shadow look and Occlusion Culling with the packaging device's quality", async () => {
    const packager = applyScalabilityPatch(defaultScalabilitySettings(), qualityPresetPatch("ultra"));
    const project = normalizeRenderProjectSettings({
      antiAliasing: { method: "fxaa" }, occlusionCulling: false,
      shadows: { filter: "pcss", softness: 0.3, autoBias: false, depthBias: 0.002, normalBias: 0.04, fadeFraction: 0.25 },
    });
    const result = await exportGame({
      platform: "web", bundleDebugger: false, startupSceneGuid: "scene-1",
      renderSettings: resolveRenderSettings(project, packager), scripts: [], assets: [], playerFiles: stubPlayer(),
    });
    if (!result.ok) throw new Error(result.error);
    const restored = parseGameManifest(new TextDecoder().decode(result.value.files.get(GAME_MANIFEST_FILE))).render;
    expect(restored).toMatchObject({ antiAliasing: { method: "fxaa" }, occlusionCulling: false, quality: { postprocessing: { antiAliasingQuality: "high" } } });
    expect(restored.shadows).toMatchObject({ ...project.shadows, distance: 40_000, preset: "ultra" });
    // What the game draws: the project's method at the packaging device's quality.
    expect(resolveAntiAliasingMode(restored.antiAliasing!.method, restored.quality.postprocessing.antiAliasingQuality)).toBe("fxaa");
  });
  it("writes the Garbage Collection Interval in seconds and reads an invalid one as the 1 s default", async () => {
    const result = await exportGame({
      platform: "web",
      bundleDebugger: false, startupSceneGuid: "scene-1", renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      garbageCollectionIntervalSeconds: 2.5, scripts: [], assets: [], playerFiles: stubPlayer(),
    });
    if (!result.ok) throw new Error(result.error);
    const json = JSON.parse(new TextDecoder().decode(result.value.files.get(GAME_MANIFEST_FILE)));
    expect(json.garbageCollectionIntervalSeconds).toBe(2.5);
    expect(parseGameManifest(JSON.stringify(json)).garbageCollectionIntervalSeconds).toBe(2.5);
    json.garbageCollectionIntervalSeconds = 0;
    expect(parseGameManifest(JSON.stringify(json)).garbageCollectionIntervalSeconds).toBe(1);
    json.garbageCollectionIntervalSeconds = 600;
    expect(parseGameManifest(JSON.stringify(json)).garbageCollectionIntervalSeconds).toBe(60);
  });

  it("writes Physics Rate and Max Physics Steps per Frame to game.json and reads them back within range", async () => {
    const exported = async (physics: { physicsRate?: number; maxPhysicsStepsPerFrame?: number }) => {
      const result = await exportGame({
        platform: "web",
        bundleDebugger: false, startupSceneGuid: "scene-1", renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
        ...physics, scripts: [], assets: [], playerFiles: stubPlayer(),
      });
      if (!result.ok) throw new Error(result.error);
      return JSON.parse(new TextDecoder().decode(result.value.files.get(GAME_MANIFEST_FILE)));
    };
    const json = await exported({ physicsRate: 120, maxPhysicsStepsPerFrame: 2 });
    expect([json.physicsRate, json.maxPhysicsStepsPerFrame]).toEqual([120, 2]);
    const parsed = parseGameManifest(JSON.stringify(json));
    expect([parsed.physicsRate, parsed.maxPhysicsStepsPerFrame]).toEqual([120, 2]);
    // Omitted: the 60 Hz, four-step defaults. Out of range: clamped, as Project Settings does.
    const defaults = await exported({});
    expect([defaults.physicsRate, defaults.maxPhysicsStepsPerFrame]).toEqual([60, 4]);
    Object.assign(json, { physicsRate: 500, maxPhysicsStepsPerFrame: 0 });
    const clamped = parseGameManifest(JSON.stringify(json));
    expect([clamped.physicsRate, clamped.maxPhysicsStepsPerFrame]).toEqual([240, 1]);
    // A manifest without them predates the exporter.
    delete json.physicsRate;
    expect(() => parseGameManifest(JSON.stringify(json))).toThrow(/physicsRate/);
  });

  it("ships every project color palette in game.json for the player", async () => {
    const colorPalettes = [
      { id: "brand", name: "Brand", swatches: [{ id: "primary", name: "Primary", color: [1, 0.5, 0, 1] as [number, number, number, number] }] },
      { id: "unused", name: "Unused", swatches: [] },
    ];
    const result = await exportGame({
      platform: "web",
      bundleDebugger: false, startupSceneGuid: "scene-1", renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      colorPalettes, scripts: [], assets: [], playerFiles: stubPlayer(),
    });
    if (!result.ok) throw new Error(result.error);
    const json = JSON.parse(new TextDecoder().decode(result.value.files.get(GAME_MANIFEST_FILE)));
    expect(json.colorPalettes).toEqual(colorPalettes);
    expect(parseGameManifest(JSON.stringify(json)).colorPalettes).toEqual(colorPalettes);
  });

  it("ships gameplay Extension libraries and their assets in game.json for the player to load", async () => {
    const library = {
      extensionGuid: "weather-guid", libraryName: "weather", label: "Weather", settings: { region: "north" },
      assets: [{ guid: "rain-guid", name: "Rain", type: "preset", values: { chance: 0.5, storms: true } }], classes: [],
      bundle: { entry: "game.ts", modules: [{ path: "game.ts", code: "exports.rain = 1;", imports: {} }] },
    };
    const withLibrary = await exportGame({
      platform: "web",
      bundleDebugger: false, startupSceneGuid: "scene-1", renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      extensionLibraries: [library], scripts: [], assets: [], playerFiles: stubPlayer(),
    });
    if (!withLibrary.ok) throw new Error(withLibrary.error);
    expect(parseGameManifest(new TextDecoder().decode(withLibrary.value.files.get(GAME_MANIFEST_FILE))).extensionLibraries).toEqual([library]);
    const without = await exportGame({
      platform: "web",
      bundleDebugger: false, startupSceneGuid: "scene-1", renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      scripts: [], assets: [], playerFiles: stubPlayer(),
    });
    if (!without.ok) throw new Error(without.error);
    expect(JSON.parse(new TextDecoder().decode(without.value.files.get(GAME_MANIFEST_FILE)))).not.toHaveProperty("extensionLibraries");
  });

  it("retains project identity in release builds", async () => {
    const result = await exportGame({
      platform: "web",
      project: { name: "Orbit Workshop", version: "2.4.0-beta.3", buildNumber: 42 },
      bundleDebugger: false,
      startupSceneGuid: "scene-1",
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      scripts: [], assets: [], playerFiles: stubPlayer(),
    });
    if (!result.ok) throw new Error("Export failed");
    const stored = new TextDecoder().decode(result.value.files.get(GAME_MANIFEST_FILE));
    expect(parseGameManifest(stored).project).toEqual({ name: "Orbit Workshop", version: "2.4.0-beta.3", buildNumber: 42 });
    // A manifest without a build number predates this exporter: the game is exported again.
    const withoutBuild = JSON.parse(stored) as { project: Record<string, unknown> };
    delete withoutBuild.project.buildNumber;
    expect(() => parseGameManifest(JSON.stringify(withoutBuild))).toThrow(/no project name, version and build number/);
  });
  it("puts index.html at the zip root and records startupSceneGuid", async () => {
    const cel = normalizeCelShadingSettings({ shadowBands: 5, lightMixing: "blend",
      outlineDistanceFadeEnabled: true, outlineFadeStart: 30, outlineFadeEnd: 90 });
    const shadows = normalizeShadowSettings({ distance: 350, profile: "high" });
    const quality = normalizeRenderingQuality({
      textures: { anisotropy: 8 },
      // Not the level's own 3 samples a side: the game starts with the count the package was made with.
      resolution: { pixelArtSamples: 2 },
    });
    expect(quality.resolution.pixelArtSamples).toBe(2);
    // The exported game draws Pixel Art as the project set it.
    const pixelArt = normalizePixelArtSettings({ enabled: true, height: 180, outlinesEnabled: true, outlineWidth: 2 });
    const result = await exportGame({
      platform: "web",
      bundleDebugger: false,
      startupSceneGuid: "scene-1",
      renderSettings: {
        ...DEFAULT_RENDER_PROJECT_SETTINGS,
        mode: "cel",
        environmentLighting: { enabled: false, intensity: 2, rotationYDegrees: 45, celStrength: 0.5 },
        cel,
        pixelArt,
        shadows,
        quality,
        customResolution: true,
        width: 1280,
        height: 720,
        blackBars: true,
        upscaling: "pixelated",
        water: { blendDistance: 24, style: "brightDay", styleWaves: true },
      },
      scripts: [],
      assets: [
        {
          guid: "scene-1",
          type: "Scene",
          sceneGuid: "scene-1",
          bytes: new TextEncoder().encode('{"name":"Main"}'),
        },
      ],
      playerFiles: stubPlayer(),
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.files.has("index.html")).toBe(true);
    expect(result.value.manifest.startupSceneGuid).toBe("scene-1");
    expect(result.value.manifest.render).toEqual({
      mode: "cel",
      largeWorldRendering: false,
      antiAliasing: { method: "msaa" },
      occlusionCulling: true,
      environmentLighting: { enabled: false, intensity: 2, rotationYDegrees: 45, celStrength: 0.5 },
      cel,
      pixelArt,
      shadows,
      quality,
      customResolution: true,
      width: 1280,
      height: 720,
      blackBars: true,
      upscaling: "pixelated",
      nativeResolutionSceneLayers: false,
      effects: DEFAULT_RENDER_EFFECTS,
      water: { blendDistance: 24, style: "brightDay", styleWaves: true },
    });
    expect(result.value.manifest.bundleDebugger).toBe(false);
    expect(result.value.fileCount).toBeLessThan(800);
    expect(result.value.manifest.assets.some((entry) => entry.guid === "scene-1")).toBe(
      true,
    );
    const zip = zipFileMap(result.value.files);
    const unzipped = unzipExport(zip);
    expect(Object.keys(unzipped)).toContain("index.html");
    expect(Object.keys(unzipped)).toContain(GAME_MANIFEST_FILE);
    expect(unzipped["index.html"]).toBeDefined();
    expect(parseGameManifest(new TextDecoder().decode(unzipped[GAME_MANIFEST_FILE])).render).toEqual(result.value.manifest.render);
  });

  it("stamps a ZIP's files with the packaging time, which web hosts tell a changed file by, inside the range of DOS dates", () => {
    onTestFinished(() => { vi.useRealTimers(); });
    const stamped = (now: Date) => {
      vi.useFakeTimers({ now, toFake: ["Date"] });
      const zip = zipFileMap(new Map([["index.html", new Uint8Array([1])]]));
      // The first local file header holds the DOS time and date at 10 and 12.
      const view = new DataView(zip.buffer, zip.byteOffset);
      const [time, date] = [view.getUint16(10, true), view.getUint16(12, true)];
      return [1980 + (date >> 9), (date >> 5) & 15, date & 31, time >> 11, (time >> 5) & 63];
    };
    expect(stamped(new Date(2031, 4, 6, 7, 8))).toEqual([2031, 5, 6, 7, 8]);
    expect(stamped(new Date(1970, 0, 1))).toEqual([1980, 1, 1, 12, 0]);
  });

  it("defaults to packed delivery with independently addressable runtime assets", async () => {
    const result = await exportGame({
      platform: "web",
      bundleDebugger: true,
      startupSceneGuid: "scene-1",
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      scripts: [],
      assets: [
        {
          guid: "scene-1",
          type: "Scene",
          sceneGuid: "scene-1",
          bytes: new Uint8Array([1, 2, 3]),
        },
      ],
      playerFiles: stubPlayer(),
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // SHA-256 of 01 02 03 starts with 039058c6f2c0.
    expect(result.value.manifest.assets[0]?.path).toBe("assets/data-0-039058c6f2c0.bin");
    expect(result.value.files.get("assets/data-0-039058c6f2c0.bin")).toEqual(new Uint8Array([1, 2, 3]));
    expect(result.value.manifest.bundleDebugger).toBe(true);
  });

  it("omits infinite loop fields from a release manifest", async () => {
    const result = await exportGame({
      platform: "web",
      bundleDebugger: false,
      startupSceneGuid: "scene-1",
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      scripts: [],
      assets: [
        {
          guid: "scene-1",
          type: "Scene",
          sceneGuid: "scene-1",
          bytes: new Uint8Array([1]),
        },
      ],
      playerFiles: stubPlayer(),
      infiniteLoopDetection: true,
      loopCount: 50,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.manifest.infiniteLoopDetection).toBeUndefined();
    expect(result.value.manifest.loopCount).toBeUndefined();
    const json = JSON.parse(
      new TextDecoder().decode(result.value.files.get(GAME_MANIFEST_FILE)),
    ) as Record<string, unknown>;
    expect(json).not.toHaveProperty("infiniteLoopDetection");
    expect(json).not.toHaveProperty("loopCount");
  });

  it("records infinite loop settings when the debugger is bundled", async () => {
    const result = await exportGame({
      platform: "web",
      bundleDebugger: true,
      startupSceneGuid: "scene-1",
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      scripts: [],
      assets: [
        {
          guid: "scene-1",
          type: "Scene",
          sceneGuid: "scene-1",
          bytes: new Uint8Array([1]),
        },
      ],
      playerFiles: stubPlayer(),
      infiniteLoopDetection: false,
      loopCount: 50,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.manifest.infiniteLoopDetection).toBe(false);
    expect(result.value.manifest.loopCount).toBe(50);
  });

  it("keeps reached scenes independently addressable in packed delivery", async () => {
    const result = await exportGame({
      platform: "web",
      bundleDebugger: false,
      startupSceneGuid: "scene-1",
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      scripts: [],
      assets: [
        {
          guid: "scene-1",
          type: "Scene",
          sceneGuid: "scene-1",
          bytes: new Uint8Array([1]),
        },
        {
          guid: "tex-boot",
          type: "Texture",
          sceneGuid: "scene-1",
          bytes: new Uint8Array([2]),
        },
        {
          guid: "scene-2",
          type: "Scene",
          sceneGuid: "scene-2",
          bytes: new Uint8Array([3]),
        },
        {
          guid: "tex-2",
          type: "Texture",
          sceneGuid: "scene-2",
          bytes: new Uint8Array([4]),
        },
      ],
      playerFiles: stubPlayer(),
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.files.get(result.value.manifest.assets.find(asset => asset.guid === "scene-2")!.path!)).toEqual(new Uint8Array([3]));
  });

  it("writes one file per asset", async () => {
    const result = await exportGame({
      platform: "web",
      bundleDebugger: false,
      startupSceneGuid: "scene-1",
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      scripts: [],
      assets: [
        {
          guid: "scene-1",
          type: "Scene",
          sceneGuid: "scene-1",
          bytes: new Uint8Array([1]),
        },
        {
          guid: "tex-1",
          type: "Texture",
          sceneGuid: "scene-1",
          bytes: new Uint8Array([2]),
        },
      ],
      playerFiles: stubPlayer(),
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.manifest.assets).toHaveLength(2);
    expect(result.value.files.get(result.value.manifest.assets[0]!.path!)).toEqual(new Uint8Array([1]));
    expect(result.value.files.get(result.value.manifest.assets[1]!.path!)).toEqual(new Uint8Array([2]));
  });

  it("records each asset's own content hash and size, in asset order, whatever the asset sizes", async () => {
    const sizes = [200_000, 1, 0, 70_000, 3, 150_000, 2, 9, 40_000, 5, 1_000];
    // Filled with a plain loop: a per-byte callback over ~460 KB outlasts the
    // default timeout under coverage instrumentation on a busy runner.
    const assets = sizes.map((size, index) => {
      const bytes = new Uint8Array(size);
      for (let at = 0; at < size; at += 1) bytes[at] = (at * 7 + index) % 256;
      return { guid: `asset-${index}`, type: "Texture", sceneGuid: "scene-1", bytes };
    });
    const result = await exportGame({
      platform: "web",
      bundleDebugger: false, startupSceneGuid: "scene-1", renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      scripts: [], playerFiles: stubPlayer(), assets,
    });
    if (!result.ok) throw new Error(result.error);
    expect(result.value.manifest.assets.map(entry => entry.guid)).toEqual(assets.map(asset => asset.guid));
    for (const [index, entry] of result.value.manifest.assets.entries()) {
      expect(entry.byteLength).toBe(sizes[index]);
      expect(entry.revision).toBe(createHash("sha256").update(assets[index]!.bytes).digest("hex"));
      // An empty payload gets no file; others are byte-exact, without an element-by-element deep equality over each
      // large array.
      if (sizes[index] === 0) { expect(entry.path).toBeUndefined(); continue; }
      const file = result.value.files.get(entry.path!);
      expect(file && Buffer.compare(file, assets[index]!.bytes)).toBe(0);
    }
  });

  it("reuses a pre-verified chunk sha256 on unmodified binary assets and ignores it when JSON stripping rewrites bytes", async () => {
    const texBytes = new Uint8Array([10, 20, 30, 40]);
    const texSha = createHash("sha256").update(texBytes).digest("hex");
    const sceneJson = new TextEncoder().encode(JSON.stringify({ id: "scene-1", actors: [], editorCamera: { position: [1, 2, 3] } }));
    const staleSha = "f".repeat(64);
    const result = await exportGame({
      platform: "web",
      bundleDebugger: false,
      startupSceneGuid: "scene-1",
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      scripts: [],
      playerFiles: stubPlayer(),
      assets: [
        { guid: "tex-1", type: "Texture", sceneGuid: "scene-1", bytes: texBytes, sha256: texSha },
        { guid: "scene-1", type: "Scene", sceneGuid: "scene-1", bytes: sceneJson, sha256: staleSha },
      ],
    });
    if (!result.ok) throw new Error(result.error);
    const texEntry = result.value.manifest.assets.find((entry) => entry.guid === "tex-1")!;
    const sceneEntry = result.value.manifest.assets.find((entry) => entry.guid === "scene-1")!;
    expect(texEntry.revision).toBe(texSha);
    // Stripping editorCamera changes the bytes so the stale pre-strip sha256 must not be reused.
    const writtenSceneBytes = result.value.files.get(sceneEntry.path!)!;
    expect(sceneEntry.revision).toBe(createHash("sha256").update(writtenSceneBytes).digest("hex"));
  });

  it("resolves a Class reference to the first exported Class naming it by guid or class id", async () => {
    const json = new TextEncoder().encode("{}");
    const result = await exportGame({
      platform: "web",
      bundleDebugger: false, startupSceneGuid: "scene", renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      scripts: [], playerFiles: stubPlayer(),
      assets: [
        { guid: "x1", type: "Class", sceneGuid: "scene", classId: "Shared", bytes: json },
        { guid: "Shared", type: "Class", sceneGuid: "scene", classId: "Other", bytes: json },
        { guid: "scene", type: "Scene", sceneGuid: "scene", bytes: json, dependencies: [], requiredDependencies: [],
          classReferences: ["Shared", "Other", "Missing"], requiredClassReferences: ["Other"] },
      ],
    });
    if (!result.ok) throw new Error(result.error);
    expect(result.value.manifest.assets.find(entry => entry.guid === "scene")).toMatchObject({
      dependencies: ["x1", "Shared"], requiredDependencies: ["Shared"],
    });
  });

  it("requires a Code class a Scene names only by class id, as it does a Class", async () => {
    const json = new TextEncoder().encode("{}");
    const result = await exportGame({
      platform: "web",
      bundleDebugger: false, startupSceneGuid: "scene", renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      scripts: [], playerFiles: stubPlayer(),
      assets: [
        { guid: "goblin", type: "Code", sceneGuid: "scene", assetPath: "assets/Goblin.code.hasset", bytes: json },
        { guid: "scene", type: "Scene", sceneGuid: "scene", bytes: json, dependencies: [], requiredDependencies: [],
          classReferences: ["Goblin"], requiredClassReferences: ["Goblin"] },
      ],
    });
    if (!result.ok) throw new Error(result.error);
    expect(result.value.manifest.assets.find(entry => entry.guid === "scene")).toMatchObject({ requiredDependencies: ["goblin"] });
  });

  it("exports namespaced sidecars to portable loose files without merging distinct asset IDs", async () => {
    const guids = ["area-emission:tex", "area-emission/tex", "area-emission_tex", "Area-emission:tex", "audioReverb:scene", "CON"];
    const result = await exportGame({
      platform: "web",
      bundleDebugger: false, startupSceneGuid: "scene-1",
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      scripts: [], playerFiles: stubPlayer(),
      assets: guids.map((guid, index) => ({
        guid, type: "AreaEmission", sceneGuid: "scene-1", bytes: new Uint8Array([index + 1]),
      })),
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const extracted = unzipExport(zipFileMap(result.value.files));
    const manifest = parseGameManifest(new TextDecoder().decode(extracted[GAME_MANIFEST_FILE]));
    expect(manifest.assets.map((entry) => entry.guid)).toEqual(guids);
    const paths = manifest.assets.map((entry) => entry.path!);
    expect(new Set(paths.map((path) => path.toLowerCase())).size).toBe(guids.length);
    for (const [index, path] of paths.entries()) {
      expect(path).not.toMatch(/[<>:"\\|?*]/);
      expect(path.split("/")).not.toEqual(expect.arrayContaining([".", ".."]));
      expect(path.split("/").at(-1)).not.toMatch(/^(con|prn|aux|nul|com[1-9]|lpt[1-9])\./i);
      expect(extracted[path]).toEqual(new Uint8Array([index + 1]));
    }
  });

  it("records authored Texture pixel size on the manifest index", async () => {
    const result = await exportGame({
      platform: "web",
      bundleDebugger: false,
      startupSceneGuid: "scene-1",
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      scripts: [],
      assets: [
        {
          guid: "scene-1",
          type: "Scene",
          sceneGuid: "scene-1",
          bytes: new Uint8Array([1]),
        },
        {
          guid: "tex-1",
          type: "Texture",
          sceneGuid: "scene-1",
          bytes: new Uint8Array([2]),
          width: 1024,
          height: 512,
        },
      ],
      playerFiles: stubPlayer(),
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(
      result.value.manifest.assets.find((entry) => entry.guid === "tex-1"),
    ).toMatchObject({ width: 1024, height: 512 });
  });

  it("fails when the file count exceeds the hard limit", async () => {
    const result = await exportGame({
      platform: "web",
      bundleDebugger: false,
      startupSceneGuid: "scene-1",
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      scripts: [],
      assets: [
        {
          guid: "scene-1",
          type: "Scene",
          sceneGuid: "scene-1",
          bytes: new Uint8Array([1]),
        },
      ],
      playerFiles: stubPlayer(),
      fileCountFail: 3,
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toBe("Export file count 4 exceeds the limit of 3.");
  });

  it("cooks Complex Collision for a meshopt-compressed Model, and warns about and ships none for a Draco-compressed one", async () => {
    const { buildBoxGlbFixture, encodeGlbJsonBin, encodePackedModelAsset } = await import("@haptic/assets");
    const { meshoptBoxGlb } = await import("@haptic/assets/test-support/meshopt-gltf");
    const payload = { importScale: 1, materialSlots: [], skeletonGuid: null, simpleColliders: [] };
    const draco = "KHR_draco_mesh_compression";
    const dracoGlb = encodeGlbJsonBin({
      asset: { version: "2.0" }, extensionsUsed: [draco], extensionsRequired: [draco],
      buffers: [{ byteLength: 40 }], bufferViews: [{ buffer: 0, byteLength: 40 }],
      accessors: [{ componentType: 5126, count: 3, type: "VEC3" }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 }, extensions: { [draco]: { bufferView: 0, attributes: { POSITION: 0 } } } }] }],
      nodes: [{ mesh: 0 }], scenes: [{ nodes: [0] }], scene: 0,
    }, new Uint8Array(40).fill(0xab));
    const scene = createDefaultScene();
    for (const guid of ["rock-model", "crate-model", "statue-model"]) {
      scene.actors.push(createActor(guid, guid, { components: [{
        id: "mesh", classId: "MeshComponent", properties: { assetGuid: guid, collisionMode: "complex" },
      }] }));
    }
    const result = await exportGame({
      platform: "web",
      bundleDebugger: false,
      startupSceneGuid: "scene-1",
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      scripts: [],
      assets: [
        { guid: "scene-1", type: "Scene", sceneGuid: "scene-1", bytes: new TextEncoder().encode(JSON.stringify(scene)) },
        { guid: "rock-model", type: "Model", sceneGuid: "scene-1", name: "Rock", bytes: encodePackedModelAsset(payload, buildBoxGlbFixture(1)) },
        // Nothing in this test loads the meshopt decoder: the export waits for it.
        { guid: "crate-model", type: "Model", sceneGuid: "scene-1", name: "Crate", bytes: encodePackedModelAsset(payload, await meshoptBoxGlb("required")) },
        { guid: "statue-model", type: "Model", sceneGuid: "scene-1", name: "Statue", bytes: encodePackedModelAsset(payload, dracoGlb) },
      ],
      playerFiles: stubPlayer(),
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.manifest.assets.filter((entry) => entry.type === COMPLEX_COLLISION_EXPORT_TYPE).map((entry) => entry.ownerGuid).sort())
      .toEqual(["crate-model", "rock-model"]);
    expect(result.value.warnings).toEqual([
      expect.stringMatching(/^Model Statue uses Use Complex Collision, but its geometry is Draco-compressed .*It has no collision in the game\.$/),
    ]);
  });

  it("warns when the file count crosses the warn threshold", async () => {
    const result = await exportGame({
      platform: "web",
      bundleDebugger: false,
      startupSceneGuid: "scene-1",
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      scripts: [],
      assets: [
        {
          guid: "scene-1",
          type: "Scene",
          sceneGuid: "scene-1",
          bytes: new Uint8Array([1]),
        },
      ],
      playerFiles: stubPlayer(),
      fileCountWarn: 1,
      fileCountFail: 1000,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.warnings.some((warning) => /800|file count|1/i.test(warning))).toBe(
      true,
    );
  });

  it("writes compiled script sources as independently addressed sidecars of their Class", async () => {
    const result = await exportGame({
      platform: "web",
      bundleDebugger: false,
      startupSceneGuid: "scene-1",
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      scripts: [
        {
          assetGuid: "hero",
          classId: "Hero",
          source: "export function onBeginPlay() {}\n",
          anchors: [
            {
              line: 1,
              column: 0,
              assetGuid: "hero",
              graphId: "event-graph",
              nodeId: "n1",
            },
          ],
          entryPoints: [{ name: "onBeginPlay", event: "onBeginPlay", isAsync: false }],
        },
      ],
      assets: [
        {
          guid: "scene-1",
          type: "Scene",
          sceneGuid: "scene-1",
          bytes: new Uint8Array([1]),
        },
        { guid: "hero", type: "Class", sceneGuid: "scene-1", bytes: new TextEncoder().encode("{}") },
      ],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const html = new TextDecoder().decode(result.value.files.get("index.html"));
    expect(html).toContain("player.js");
    expect(html.toLowerCase()).toContain("<!doctype html>");
    const code = result.value.manifest.assets.find(asset => asset.type === "CompiledScript" && asset.ownerGuid === "hero")!;
    const compiled = JSON.parse(new TextDecoder().decode(result.value.files.get(code.path!)));
    expect(compiled).toMatchObject({ assetGuid: "hero", classId: "Hero", anchors: [{ line: 1 }] });
    expect(result.value.manifest.assets.find(asset => asset.guid === "hero")).toMatchObject({ classId: "Hero", requiredDependencies: [code.guid] });
  });

  it("fails instead of inventing a Class for a compiled script whose asset is not exported", async () => {
    const result = await exportGame({ platform: "web", bundleDebugger: false, startupSceneGuid: "scene-1", renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      scripts: [{ assetGuid: "ghost", classId: "Ghost", source: "", anchors: [], entryPoints: [] }],
      assets: [{ guid: "scene-1", type: "Scene", sceneGuid: "scene-1", bytes: new Uint8Array([1]) }],
    });
    expect(result).toEqual({ ok: false, error: "Compiled script Ghost has no exported asset ghost." });
  });

  it("never treats a display name as an asset or Game Instance identity, nor a guid as its class id", async () => {
    const result = await exportGame({ platform: "web", bundleDebugger: false, startupSceneGuid: "scene-1", renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      gameInstanceClass: "MyGame",
      scripts: [{ assetGuid: "game", classId: "MyGame", source: "", anchors: [], entryPoints: [] }],
      assets: [
        { guid: "scene-1", type: "Scene", sceneGuid: "scene-1", bytes: new Uint8Array([1]), dependencies: ["Rock"], requiredDependencies: ["Rock"] },
        { guid: "game", type: "Class", sceneGuid: "scene-1", name: "Game Instance", bytes: new TextEncoder().encode("{}") },
        { guid: "rock", type: "Texture", sceneGuid: "scene-1", name: "Rock", bytes: new Uint8Array([2]) },
        { guid: "label", type: "Texture", sceneGuid: "scene-1", name: "MyGame", bytes: new Uint8Array([3]) },
        { guid: "MyGame", type: "Texture", sceneGuid: "scene-1", name: "Banner", bytes: new Uint8Array([4]) },
      ],
    });
    if (!result.ok) throw new Error(result.error);
    const byGuid = new Map(result.value.manifest.assets.map(asset => [asset.guid, asset]));
    expect(byGuid.get("game")?.startupRequired).toBe(true);
    expect(byGuid.get("label")?.startupRequired).toBeUndefined();
    expect(byGuid.get("MyGame")?.startupRequired).toBeUndefined();
    expect(byGuid.get("scene-1")?.requiredDependencies).not.toContain("rock");
  });

  it("packs only the world physics engine when no SceneLayers are exported", async () => {
    const player = new Map([
      ["index.html", new TextEncoder().encode("<html></html>")],
      ["player.js", new TextEncoder().encode("void 0")],
      ["havok/HavokPhysics.wasm", new Uint8Array([1])],
      ["assets/HavokPhysics_es.js", new TextEncoder().encode("havok")],
      ["assets/rapier.es.js", new TextEncoder().encode("rapier")],
      ["coi-serviceworker.js", new TextEncoder().encode("/* coi */")],
    ]);
    const three = await exportGame({
      platform: "web",
      bundleDebugger: false,
      startupSceneGuid: "scene-1",
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      physicsWorld: "3d",
      scripts: [],
      assets: [
        {
          guid: "scene-1",
          type: "Scene",
          sceneGuid: "scene-1",
          bytes: new Uint8Array([1]),
        },
      ],
      playerFiles: player,
    });
    expect(three.ok).toBe(true);
    if (!three.ok) return;
    expect(three.value.files.has("havok/HavokPhysics.wasm")).toBe(true);
    expect(three.value.files.has("assets/HavokPhysics_es.js")).toBe(true);
    expect(three.value.files.has("assets/rapier.es.js")).toBe(false);

    const two = await exportGame({
      platform: "web",
      bundleDebugger: false,
      startupSceneGuid: "scene-1",
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      physicsWorld: "2d",
      scripts: [],
      assets: [
        {
          guid: "scene-1",
          type: "Scene",
          sceneGuid: "scene-1",
          bytes: new Uint8Array([1]),
        },
      ],
      playerFiles: player,
    });
    expect(two.ok).toBe(true);
    if (!two.ok) return;
    expect(two.value.files.has("assets/rapier.es.js")).toBe(true);
    expect(two.value.files.has("havok/HavokPhysics.wasm")).toBe(false);
    expect(two.value.files.has("assets/HavokPhysics_es.js")).toBe(false);
  });

  const sceneLayerAsset = (guid: string, physicsEnabled: boolean) => {
    const layer = createDefaultSceneLayer();
    layer.settings.physicsEnabled = physicsEnabled;
    return { guid, type: "SceneLayer", sceneGuid: "scene-1", bytes: new TextEncoder().encode(JSON.stringify(layer)) };
  };
  const physicsPlayerFiles = () => new Map([
    ...stubPlayer(),
    ["havok/HavokPhysics.wasm", new Uint8Array([1])],
    ["assets/HavokPhysics_es.js", new TextEncoder().encode("havok")],
    ["assets/rapier.es.js", new TextEncoder().encode("rapier")],
  ]);

  it(
    "retains Rapier for a physics-enabled SceneLayer alongside a 3d world",
    async () => {
      const result = await exportGame({
        platform: "web",
        bundleDebugger: false,
        startupSceneGuid: "scene-1",
        renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
        physicsWorld: "3d",
        scripts: [],
        assets: [
          {
            guid: "scene-1",
            type: "Scene",
            sceneGuid: "scene-1",
            bytes: new Uint8Array([1]),
          },
          sceneLayerAsset("hud", false),
          sceneLayerAsset("minigame", true),
        ],
        playerFiles: physicsPlayerFiles(),
      });
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.value.files.has("assets/rapier.es.js")).toBe(true);
      expect(result.value.files.has("havok/HavokPhysics.wasm")).toBe(true);
      expect(result.value.files.has("assets/HavokPhysics_es.js")).toBe(true);
      expect(result.value.manifest.physicsWorld).toBe("3d");
    },
  );

  it("omits Rapier from a 3d export whose SceneLayers all leave physics off", async () => {
    const result = await exportGame({
      platform: "web",
      bundleDebugger: false,
      startupSceneGuid: "scene-1",
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      physicsWorld: "3d",
      scripts: [],
      assets: [
        { guid: "scene-1", type: "Scene", sceneGuid: "scene-1", bytes: new Uint8Array([1]) },
        sceneLayerAsset("hud", false),
        sceneLayerAsset("pause-menu", false),
      ],
      playerFiles: physicsPlayerFiles(),
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.files.has("assets/rapier.es.js")).toBe(false);
    expect(result.value.files.has("havok/HavokPhysics.wasm")).toBe(true);
    expect(result.value.files.has("assets/HavokPhysics_es.js")).toBe(true);
    expect(result.value.manifest.assets.filter((asset) => asset.type === "SceneLayer").map((asset) => asset.guid))
      .toEqual(["hud", "pause-menu"]);
  });

  it.each<["2d" | "3d", unknown, boolean, boolean]>([
    ["2d", { settings: { physicsWorld: "3d" }, viewportMode: "2d" }, true, true],
    ["3d", { settings: { physicsWorld: "2d" }, viewportMode: "3d" }, true, true],
    // A Scene without the setting follows its Viewport, as the player reads it.
    ["3d", { viewportMode: "2d" }, true, true],
    ["2d", { settings: { physicsWorld: "2d" }, viewportMode: "3d" }, false, true],
    ["3d", { settings: { physicsWorld: "3d" }, viewportMode: "2d" }, true, false],
  ])("packs the engines of a game starting in %s with a second Scene of %j", async (physicsWorld, second, havok, rapier) => {
    const result = await exportGame({
      platform: "web", bundleDebugger: false, startupSceneGuid: "scene-1", renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      physicsWorld, scripts: [], playerFiles: physicsPlayerFiles(),
      assets: [{ settings: { physicsWorld } }, second].map((scene, index) => ({
        guid: `scene-${index + 1}`, type: "Scene", sceneGuid: `scene-${index + 1}`, bytes: new TextEncoder().encode(JSON.stringify(scene)),
      })),
    });
    if (!result.ok) throw new Error(result.error);
    expect(result.value.files.has("havok/HavokPhysics.wasm")).toBe(havok);
    expect(result.value.files.has("assets/rapier.es.js")).toBe(rapier);
    expect(result.value.manifest.physicsWorld).toBe(physicsWorld);
  });

  it("parses each Scene and Scene Layer document once per export, and keeps Rapier for an unreadable layer", async () => {
    const layer = sceneLayerAsset("hud", false);
    const scene = { guid: "scene-1", type: "Scene", sceneGuid: "scene-1", bytes: new TextEncoder().encode(JSON.stringify({ name: "Level", actors: [] })) };
    const parse = vi.spyOn(JSON, "parse");
    try {
      const result = await exportGame({
        platform: "web", bundleDebugger: false, startupSceneGuid: "scene-1", renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
        physicsWorld: "3d", scripts: [], assets: [scene, layer], playerFiles: physicsPlayerFiles(),
      });
      if (!result.ok) throw new Error(result.error);
      // The physics worlds, the Complex Collision scan, dependency metadata and editor-only field stripping read one parse.
      const parsesOf = (bytes: Uint8Array) => parse.mock.calls.filter(([text]) => text === new TextDecoder().decode(bytes)).length;
      expect(parsesOf(layer.bytes)).toBe(1);
      expect(parsesOf(scene.bytes)).toBe(1);
      expect(result.value.files.has("assets/rapier.es.js")).toBe(false);
    } finally { parse.mockRestore(); }
    const unreadable = await exportGame({
      platform: "web", bundleDebugger: false, startupSceneGuid: "scene-1", renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      physicsWorld: "3d", scripts: [], assets: [scene, { ...layer, bytes: new TextEncoder().encode("{") }], playerFiles: physicsPlayerFiles(),
    });
    if (!unreadable.ok) throw new Error(unreadable.error);
    expect(unreadable.value.files.has("assets/rapier.es.js")).toBe(true);
  });

  it("inlines every link to a stylesheet verbatim and keeps an unlinked stylesheet", async () => {
    const theme = "a::after{content:\"$& </style>\"}";
    const result = await exportGame({
      platform: "web",
      bundleDebugger: false, startupSceneGuid: "scene-1", renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS), scripts: [], assets: [],
      playerFiles: new Map([
        ["index.html", new TextEncoder().encode(
          `<html><head><link rel="stylesheet" href="styles/theme.css"><link rel="stylesheet" href="./styles/theme.css"></head></html>`,
        )],
        ["styles/theme.css", new TextEncoder().encode(theme)],
        ["styles/unlinked.css", new TextEncoder().encode("p{}")],
      ]),
    });
    if (!result.ok) throw new Error(result.error);
    const html = new TextDecoder().decode(result.value.files.get("index.html"));
    const inline = `<style>${theme.replace("</style", "<\\/style")}</style>`;
    expect(html).toBe(`<html><head>${inline}${inline}</head></html>`);
    expect(result.value.files.has("styles/theme.css")).toBe(false);
    expect(result.value.files.has("styles/unlinked.css")).toBe(true);
  });

  describe("the build a web page asks for its files by", () => {
    const page = `<!doctype html><html><head><title>Game</title><script src="./coi-serviceworker.js"></script>
<script type="module" crossorigin src="./player.js"></script><link rel="help" href="./missing.html"></head><body></body></html>`;
    const packaged = async (overrides: Partial<Parameters<typeof exportGame>[0]> = {}, player = "one") => {
      const result = await exportGame({
        startupSceneGuid: "scene-1", bundleDebugger: false, platform: "web", scripts: [],
        assets: [{ guid: "scene-1", type: "Scene", sceneGuid: "scene-1", bytes: new TextEncoder().encode(JSON.stringify(createDefaultScene())) }],
        renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
        playerFiles: new Map([["index.html", page], ["player.js", player], ["coi-serviceworker.js", ""]].map(([path, text]) => [path!, new TextEncoder().encode(text)])),
        ...overrides,
      });
      if (!result.ok) throw new Error(result.error);
      return { files: result.value.files, manifest: result.value.manifest, html: new TextDecoder().decode(result.value.files.get("index.html")) };
    };

    it("is the same for the same content and changes with the player or the game", async () => {
      const first = await packaged(), again = await packaged();
      expect(first.manifest.buildId).toMatch(/^[0-9a-f]{12}$/);
      expect([...again.files]).toEqual([...first.files]);
      const ids = [first, await packaged({}, "two"), await packaged({ project: { name: "Other", version: "1", buildNumber: 1 } })].map(({ manifest }) => manifest.buildId);
      expect(new Set(ids).size).toBe(3);
    });

    it("names the page's own files by it, and leaves the service worker and unknown links alone", async () => {
      const { html, manifest, files } = await packaged({ appIcon: undefined });
      expect(html).toContain(`src="./player.js?v=${manifest.buildId}"`);
      expect(html).toContain('src="./coi-serviceworker.js"');
      expect(html).toContain('href="./missing.html"');
      expect(parseGameManifest(new TextDecoder().decode(files.get("game.json"))).buildId).toBe(manifest.buildId);
    });

    it.each([{ platform: "windows" as const }, { platform: "ios" as const }, { includePreviewDiagnostics: true, bundleDebugger: true }])("is absent from a package no browser keeps files of: %j", async (overrides) => {
      const { html, manifest } = await packaged(overrides);
      expect(manifest.buildId).toBeUndefined();
      expect(html).toContain('src="./player.js"');
    });
  });

  it("inlines CSS into index.html and keeps wasm as a real file", async () => {
    const result = await exportGame({
      platform: "web",
      bundleDebugger: false,
      startupSceneGuid: "scene-1",
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      scripts: [],
      assets: [
        {
          guid: "scene-1",
          type: "Scene",
          sceneGuid: "scene-1",
          bytes: new Uint8Array([1]),
        },
      ],
      playerFiles: new Map([
        [
          "index.html",
          new TextEncoder().encode(
            `<!doctype html><html><head><link rel="stylesheet" href="./player.css"></head><body><script src="./player.js"></script></body></html>`,
          ),
        ],
        ["player.css", new TextEncoder().encode("canvas{display:block}")],
        ["player.js", new TextEncoder().encode("void 0")],
        ["havok/HavokPhysics.wasm", new Uint8Array([0, 97, 115, 109])],
        ["coi-serviceworker.js", new TextEncoder().encode("/* coi */")],
      ]),
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const html = new TextDecoder().decode(result.value.files.get("index.html"));
    expect(html).toContain("canvas{display:block}");
    expect(result.value.files.has("player.css")).toBe(false);
    expect(result.value.files.has("havok/HavokPhysics.wasm")).toBe(true);
    expect(result.value.files.has("coi-serviceworker.js")).toBe(true);
    expect(result.value.fileCount).toBeLessThan(800);
  });

  it("records pixelsPerUnit and Font names on the manifest", async () => {
    const result = await exportGame({
      platform: "web",
      bundleDebugger: false,
      startupSceneGuid: "scene-1",
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      pixelsPerUnit: 64,
      sortingLayers: ["Default", "Custom", "Props"],
      pixelPerfect: true,
      nearestTextures: true,
      // The first is a Texture this game does not pack.
      textureSamplers: { elsewhere: { wrapU: "clamp" }, "font-1": { wrapV: "mirror", mipmaps: "off", smoothFiltering: true, flipGreenChannel: true } },
      touchMinTargetPx: 48,
      scripts: [],
      assets: [
        {
          guid: "scene-1",
          type: "Scene",
          sceneGuid: "scene-1",
          bytes: new Uint8Array([1]),
        },
        {
          guid: "font-1",
          type: "Font",
          sceneGuid: "scene-1",
          name: "Display",
          bytes: new Uint8Array([2, 3]),
        },
      ],
      playerFiles: stubPlayer(),
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.manifest.pixelsPerUnit).toBe(64);
    expect(parseGameManifest(new TextDecoder().decode(result.value.files.get("game.json")!)).sortingLayers).toEqual(["Default", "Custom", "Props"]);
    expect(result.value.manifest.pixelPerfect).toBe(true);
    expect(parseGameManifest(new TextDecoder().decode(result.value.files.get("game.json")!)).nearestTextures).toBe(true);
    expect(parseGameManifest(new TextDecoder().decode(result.value.files.get("game.json")!)).textureSamplers).toEqual({ "font-1": { wrapV: "mirror", mipmaps: "off", smoothFiltering: true, flipGreenChannel: true } });
    expect(result.value.manifest.touchMinTargetPx).toBe(48);
    expect(
      result.value.manifest.assets.find((entry) => entry.guid === "font-1")?.name,
    ).toBe("Display");
  });

  it.each([false, true])("rejects a game.json missing any field the exporter writes (debugger=%s)", async (bundleDebugger) => {
    const result = await exportGame({ platform: "web", bundleDebugger, startupSceneGuid: "scene-1", renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS), scripts: [], assets: [] });
    if (!result.ok) throw new Error(result.error);
    const current = JSON.parse(new TextDecoder().decode(result.value.files.get(GAME_MANIFEST_FILE))) as Record<string, unknown>;
    expect(parseGameManifest(JSON.stringify(current)).bundleDebugger).toBe(bundleDebugger);
    // Only a web package has a build id: a Preview Build's manifest and the native ones go without.
    for (const field of Object.keys(current).filter((name) => name !== "buildId")) {
      const outdated = { ...current };
      delete outdated[field];
      expect(() => parseGameManifest(JSON.stringify(outdated)), field).toThrow(/rebuild this game with the current exporter/);
    }
  });

  it("writes Audio occlusion into game.json", async () => {
    const on = await exportGame({
      platform: "web",
      bundleDebugger: false,
      startupSceneGuid: "scene-1",
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      scripts: [],
      assets: [
        {
          guid: "scene-1",
          type: "Scene",
          sceneGuid: "scene-1",
          bytes: new Uint8Array([1]),
        },
      ],
      playerFiles: stubPlayer(),
    });
    expect(on.ok).toBe(true);
    if (!on.ok) return;
    expect(on.value.manifest.occlusionEnabled).toBe(true);
    const off = await exportGame({
      platform: "web",
      bundleDebugger: false,
      startupSceneGuid: "scene-1",
      occlusionEnabled: false,
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      scripts: [],
      assets: [
        {
          guid: "scene-1",
          type: "Scene",
          sceneGuid: "scene-1",
          bytes: new Uint8Array([1]),
        },
      ],
      playerFiles: stubPlayer(),
    });
    expect(off.ok).toBe(true);
    if (!off.ok) return;
    expect(off.value.manifest.occlusionEnabled).toBe(false);
    expect(
      parseGameManifest(
        new TextDecoder().decode(off.value.files.get(GAME_MANIFEST_FILE)!),
      ).occlusionEnabled,
    ).toBe(false);
  });

  it("writes the Font Global Fallback into game.json, sans-serif when unset", async () => {
    const exportWith = (globalFallback?: string) => exportGame({
      platform: "web",
      bundleDebugger: false,
      startupSceneGuid: "scene-1",
      ...(globalFallback === undefined ? {} : { globalFallback }),
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      scripts: [],
      assets: [{ guid: "scene-1", type: "Scene", sceneGuid: "scene-1", bytes: new Uint8Array([1]) }],
      playerFiles: stubPlayer(),
    });
    const serif = await exportWith(" serif ");
    if (!serif.ok) throw new Error(serif.error);
    expect(serif.value.manifest.globalFallback).toBe("serif");
    expect(parseGameManifest(new TextDecoder().decode(serif.value.files.get(GAME_MANIFEST_FILE)!)).globalFallback).toBe("serif");
    const unset = await exportWith();
    if (!unset.ok) throw new Error(unset.error);
    expect(unset.value.manifest.globalFallback).toBe("sans-serif");
  });

  it("writes Audio reverb scales into game.json", async () => {
    const result = await exportGame({
      platform: "web",
      bundleDebugger: false,
      startupSceneGuid: "scene-1",
      reverbWetScale: 1.5,
      reverbDecayScale: 0.25,
      reverbDampingScale: 2,
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      scripts: [],
      assets: [
        {
          guid: "scene-1",
          type: "Scene",
          sceneGuid: "scene-1",
          bytes: new Uint8Array([1]),
        },
      ],
      playerFiles: stubPlayer(),
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.manifest.reverbWetScale).toBe(1.5);
    expect(result.value.manifest.reverbDecayScale).toBe(0.25);
    expect(result.value.manifest.reverbDampingScale).toBe(2);
    expect(
      parseGameManifest(new TextDecoder().decode(result.value.files.get(GAME_MANIFEST_FILE)!)),
    ).toMatchObject({
      reverbWetScale: 1.5,
      reverbDecayScale: 0.25,
      reverbDampingScale: 2,
    });
  });

  it("records Animation catalog payloads as JSON", async () => {
    const payload = {
      clipName: "Idle",
      modelGuid: "hero-model",
      skeletonGuid: "hero-skel",
      durationMs: 1800,
    };
    const result = await exportGame({
      platform: "web",
      bundleDebugger: false,
      startupSceneGuid: "scene-1",
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      scripts: [],
      assets: [
        {
          guid: "scene-1",
          type: "Scene",
          sceneGuid: "scene-1",
          bytes: new TextEncoder().encode('{"name":"Main"}'),
        },
        {
          guid: "hero-idle-anim",
          type: "Animation",
          sceneGuid: "scene-1",
          name: "Hero_Idle",
          bytes: new TextEncoder().encode(JSON.stringify(payload)),
        },
      ],
      playerFiles: stubPlayer(),
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(
      result.value.manifest.assets.find((entry) => entry.guid === "hero-idle-anim"),
    ).toEqual(
      expect.objectContaining({
        guid: "hero-idle-anim",
        type: "Animation",
        encoding: "json",
        name: "Hero_Idle",
      }),
    );
  });

  it("records Font names on index entries", async () => {
    const result = await exportGame({
      platform: "web",
      bundleDebugger: false,
      startupSceneGuid: "scene-1",
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      scripts: [],
      assets: [
        {
          guid: "font-1",
          type: "Font",
          sceneGuid: "scene-1",
          name: "Display",
          bytes: new Uint8Array([2, 3]),
        },
      ],
      playerFiles: stubPlayer(),
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(
      result.value.manifest.assets.find((entry) => entry.guid === "font-1")?.name,
    ).toBe("Display");
  });

  it("writes standalone stream sidecar files and metadata-only envelopes for streamed Audio assets", async () => {
    const { encodePackedAudioAsset, decodePackedAudioAsset } = await import("@haptic/assets");
    const mp3 = new Uint8Array([0x49, 0x44, 0x33, 0x04, 0xaa, 0xbb, 0xcc]);
    const wav = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x41, 0x56, 0x45, 0x01]);
    const result = await exportGame({
      platform: "web",
      bundleDebugger: false,
      startupSceneGuid: "scene-1",
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      scripts: [],
      assets: [
        {
          guid: "bgm",
          type: "Audio",
          sceneGuid: "scene-1",
          bytes: encodePackedAudioAsset({ playbackMode: "streamed", loop: true }, mp3),
        },
        {
          guid: "sfx",
          type: "Audio",
          sceneGuid: "scene-1",
          bytes: encodePackedAudioAsset({ playbackMode: "decoded" }, wav),
        },
      ],
      playerFiles: stubPlayer(),
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const bgmEntry = result.value.manifest.assets.find((entry) => entry.guid === "bgm")!;
    const sfxEntry = result.value.manifest.assets.find((entry) => entry.guid === "sfx")!;
    expect(bgmEntry.streamClips?.source).toMatch(/^assets\/stream-0-[0-9a-f]{12}\.mp3$/);
    expect(bgmEntry.streamRevisions?.source).toMatch(/^[0-9a-f]{64}$/);
    expect(result.value.files.get(bgmEntry.streamClips!.source!)).toEqual(mp3);
    const bgmPacked = decodePackedAudioAsset(result.value.files.get(bgmEntry.path!)!)!;
    expect(bgmPacked.payload.playbackMode).toBe("streamed");
    expect(bgmPacked.source.byteLength).toBe(0);
    expect(sfxEntry.streamClips).toBeUndefined();
    expect(sfxEntry.streamRevisions).toBeUndefined();
    expect(decodePackedAudioAsset(result.value.files.get(sfxEntry.path!)!)!.source).toEqual(wav);

    // Replacing streamed clip bytes must change both the sidecar path and streamRevisions digest.
    const mp3Updated = new Uint8Array([0x49, 0x44, 0x33, 0x04, 0x11, 0x22, 0x33]);
    const second = await exportGame({
      platform: "web",
      bundleDebugger: false,
      startupSceneGuid: "scene-1",
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      scripts: [],
      assets: [
        {
          guid: "bgm",
          type: "Audio",
          sceneGuid: "scene-1",
          bytes: encodePackedAudioAsset({ playbackMode: "streamed", loop: true }, mp3Updated),
        },
      ],
      playerFiles: stubPlayer(),
    });
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    const bgmSecond = second.value.manifest.assets.find((entry) => entry.guid === "bgm")!;
    expect(bgmSecond.streamClips?.source).not.toBe(bgmEntry.streamClips?.source);
    expect(bgmSecond.streamRevisions?.source).not.toBe(bgmEntry.streamRevisions?.source);
  });
});


it("retains stable input asset controls in an exported player manifest", async () => {
  const inputAssets = [{ guid: "jump", name: "Jump", type: "InputAction" as const, valueType: "button" as const, bindings: [{ id: "keyboard", device: "key" as const, code: "KeyJ" }] }];
  const result = await exportGame({ platform: "web", bundleDebugger: false, startupSceneGuid: "scene-1", renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS), scripts: [], assets: [], playerFiles: stubPlayer(), inputAssets });
  if (!result.ok) throw new Error("Export failed");
  expect(parseGameManifest(new TextDecoder().decode(result.value.files.get(GAME_MANIFEST_FILE))).inputAssets).toEqual(inputAssets);
});
