import { describe, expect, it, vi } from "vitest";
import {
  applyScalabilityPatch,
  createActor,
  createDefaultScene,
  createDefaultSceneLayer,
  createText2DComponent,
  DEFAULT_RENDER_PROJECT_SETTINGS,
  normalizeScene,
  normalizeSceneLayer,
  normalizeRenderSettings,
  overallQualityLabel,
  QUALITY_LEVELS,
  qualityPresetPatch,
  qualitySettingPatch,
  resolveRenderingQuality,
} from "@haptic/core";
import { exportGame, packedContentFromGame, GAME_MANIFEST_FILE, AREA_EMISSION_EXPORT_TYPE, areaEmissionExportGuid, FONT_FACETYPE_EXPORT_TYPE, FONT_MSDF_EXPORT_TYPE, FONT_MSDF_ATLAS_EXPORT_TYPE, fontFacetypeExportGuid, fontMsdfExportGuid, fontMsdfAtlasExportGuid } from "@haptic/exporter";
import { AREA_EMISSION_EDGE, encodeAreaEmission, installedAssetIdentity } from "@haptic/assets";
import { createInProcessRuntime } from "@haptic/runtime";
import { loadGameFromFiles, loadGameFromHttp, onSecurePage } from "./artifact";

// Counts the passes over Scene and Scene Layer documents; the real normalization still runs.
vi.mock("@haptic/core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@haptic/core")>();
  return { ...actual, normalizeScene: vi.fn(actual.normalizeScene), normalizeSceneLayer: vi.fn(actual.normalizeSceneLayer) };
});

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

const encoder = new TextEncoder();
/** Response bodies need ArrayBuffer-backed views; exported bytes never use SharedArrayBuffer. */
const body = (bytes: Uint8Array | undefined) => bytes as Uint8Array<ArrayBuffer> | undefined;
/** The bytes an installed source Blob owns. */
const bytesOf = async (source: Blob | undefined) => source ? new Uint8Array(await source.arrayBuffer()) : undefined;

describe("loadGameFromFiles", () => {
  it("uses a valid native fetch receiver for default HTTP source loading", async () => {
    const exported = await exportGame({ platform: "web", bundleDebugger: false, startupSceneGuid: "scene", renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS), scripts: [], assets: [
      { guid: "scene", type: "Scene", sceneGuid: "scene", bytes: encoder.encode(JSON.stringify(createDefaultScene())) },
    ] });
    if (!exported.ok) throw new Error(exported.error);
    const requested: string[] = [];
    vi.stubGlobal("fetch", async function (this: unknown, input: RequestInfo | URL) {
      if (this !== undefined && this !== globalThis) throw new TypeError("Failed to execute 'fetch' on 'Window': Illegal invocation");
      const path = new URL(String(input)).pathname.slice(1);
      requested.push(path);
      return new Response(body(exported.value.files.get(path)));
    });
    try {
      const game = await loadGameFromHttp("https://game.example/");
      expect(game.scenes.has("scene")).toBe(true);
      expect(requested).toEqual([GAME_MANIFEST_FILE, exported.value.manifest.assets.find(asset => asset.guid === "scene")!.path]);
      game.dispose!();
    } finally { vi.unstubAllGlobals(); }
  });
  it.each([
    ["phone", "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148", 5],
    ["tablet", "Mozilla/5.0 (Linux; Android 15; SM-X910) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36", 5],
    ["desktop", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36", 0],
  ])("loads a game at the quality it was packaged at on a %s, at each level and Custom", async (_device, userAgent, maxTouchPoints) => {
    vi.stubGlobal("navigator", { userAgent, maxTouchPoints });
    try {
      const start = normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS);
      const packaged = [
        ...QUALITY_LEVELS.map((level) => applyScalabilityPatch(start, qualityPresetPatch(level))),
        applyScalabilityPatch(start, qualitySettingPatch("resolution", { scale: 0.6 })),
      ];
      for (const renderSettings of packaged) {
        const exported = await exportGame({ platform: "web", bundleDebugger: false, startupSceneGuid: "scene", renderSettings, scripts: [], assets: [
          { guid: "scene", type: "Scene", sceneGuid: "scene", bytes: encoder.encode(JSON.stringify(createDefaultScene())) },
        ] });
        if (!exported.ok) throw new Error(exported.error);
        const game = await loadGameFromHttp("https://game.example/", async (input) =>
          new Response(body(exported.value.files.get(new URL(String(input)).pathname.slice(1)))));
        expect(game.manifest.render, overallQualityLabel(resolveRenderingQuality(renderSettings))).toEqual(renderSettings);
        game.dispose!();
      }
    } finally { vi.unstubAllGlobals(); }
  });
  it("keeps deferred compiled Class code unread and releases it after its final source owner", async () => {
    const script = { assetGuid: "prefab", classId: "Prefab", source: "export function onBeginPlay() {}", anchors: [], entryPoints: [{ name: "onBeginPlay", event: "onBeginPlay", isAsync: false }] };
    const exported = await exportGame({ platform: "web", bundleDebugger: false, startupSceneGuid: "scene", renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS), scripts: [script], assets: [
      { guid: "scene", type: "Scene", sceneGuid: "scene", dependencies: ["prefab"], requiredDependencies: [], bytes: encoder.encode(JSON.stringify(createDefaultScene())) },
      { guid: "prefab", type: "Class", sceneGuid: "scene", requiredDependencies: [], bytes: encoder.encode("{}") },
    ] });
    if (!exported.ok) throw new Error(exported.error);
    const paths: string[] = [];
    const metadata = new Map([...exported.value.files].filter(([path]) => path === GAME_MANIFEST_FILE));
    const game = await loadGameFromFiles(metadata, { readFile: async path => { paths.push(path); return exported.value.files.get(path)!; } });
    const scriptEntry = exported.value.manifest.assets.find(asset => asset.type === "CompiledScript" && asset.ownerGuid === "prefab")!;
    const scriptPath = scriptEntry.path!;
    expect(game.scripts).toEqual([]);
    expect(paths).not.toContain(scriptPath);
    expect(game.manifest.assets.find(asset => asset.guid === "prefab")?.classId).toBe("Prefab");
    const request = (consumer: string) => game.acquireAssets!(["prefab"], { consumer, signal: new AbortController().signal });
    const [first, second] = await Promise.all([request("left"), request("right")]);
    expect(paths.filter(path => path === scriptPath)).toHaveLength(1);
    expect(game.scripts).toEqual([script]);
    first.release();
    game.assets!.trim({ force: true });
    expect(game.scripts).toEqual([script]);
    second.release();
    game.assets!.trim({ force: true });
    expect(game.scripts).toEqual([]);
    expect(game.payloads.has(scriptEntry.guid)).toBe(false);
    expect(game.decodedPayloads!.has(scriptEntry.guid)).toBe(false);
    game.dispose!();
  });
  it("reads only selected Font representations and resolves a later default-font consumer offline", async () => {
    // An MSDF text without a Font draws the Default Font: its atlas pair, and its source for glyphs the atlas lacks.
    const scene = { ...createDefaultScene(), actors: [{ classId: "Actor", components: [{ classId: "2DTextComponent", properties: { renderer: "msdf" } }] }] };
    const exported = await exportGame({ platform: "web", bundleDebugger: false, startupSceneGuid: "scene", defaultFontGuid: "font", renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS), scripts: [], assets: [
      { guid: "scene", type: "Scene", sceneGuid: "scene", bytes: encoder.encode(JSON.stringify(scene)) },
      { guid: "font", type: "Font", name: "Body", sceneGuid: "scene", bytes: new Uint8Array([1]) },
      { guid: fontFacetypeExportGuid("font"), type: FONT_FACETYPE_EXPORT_TYPE, sceneGuid: "scene", bytes: encoder.encode("{}") },
      { guid: fontMsdfExportGuid("font"), type: FONT_MSDF_EXPORT_TYPE, sceneGuid: "scene", bytes: encoder.encode("{}") },
      { guid: fontMsdfAtlasExportGuid("font"), type: FONT_MSDF_ATLAS_EXPORT_TYPE, sceneGuid: "scene", bytes: new Uint8Array([2]) },
    ] });
    if (!exported.ok) throw new Error(exported.error);
    const paths: string[] = [];
    const metadata = new Map([...exported.value.files].filter(([path]) => path === GAME_MANIFEST_FILE));
    const game = await loadGameFromFiles(metadata, { readFile: async path => { paths.push(path); return exported.value.files.get(path)!; } });
    const path = (guid: string) => exported.value.manifest.assets.find(asset => asset.guid === guid)!.path!;
    expect(paths).toEqual(expect.arrayContaining([path("scene"), path("font"), path(fontMsdfExportGuid("font")), path(fontMsdfAtlasExportGuid("font"))]));
    expect(paths).not.toContain(path(fontFacetypeExportGuid("font")));
    expect(game.fontBytes.has("font")).toBe(true);
    expect(game.fontMsdfJson.has("font")).toBe(true);
    expect(game.fontMsdfPng.has("font")).toBe(true);
    // A later Bitmap consumer of the Default Font shares the face already read.
    const later = await game.acquireAssets!([], { consumer: "dynamic-text", signal: new AbortController().signal, fontModes: new Map([["", new Set(["bitmap" as const])]]) });
    expect(paths.filter(entry => entry === path("font"))).toHaveLength(1);
    expect(later.assetGuids?.has("font")).toBe(true);
    later.release();
    game.assets!.trim({ force: true });
    expect(game.fontBytes.has("font")).toBe(true);
    game.releaseStartup!();
    game.assets!.trim({ force: true });
    expect(game.fontBytes.size).toBe(0);
    expect(game.fontMsdfPng.size).toBe(0);
    game.dispose!();
  });
  it("boots with a source-only Font that 3D Text and MSDF 2D Text select", async () => {
    const scene = { ...createDefaultScene(), actors: [{ classId: "Actor", components: [
      { classId: "Text3DComponent", properties: { fontAssetGuid: "font" } },
      { classId: "2DTextComponent", properties: { fontAssetGuid: "font", renderer: "msdf" } },
    ] }] };
    const exported = await exportGame({ platform: "web", bundleDebugger: false, startupSceneGuid: "scene", renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS), scripts: [], assets: [
      { guid: "scene", type: "Scene", sceneGuid: "scene", bytes: encoder.encode(JSON.stringify(scene)) },
      { guid: "font", type: "Font", name: "Body", sceneGuid: "scene", bytes: new Uint8Array([1]) },
    ] });
    if (!exported.ok) throw new Error(exported.error);
    const game = await loadGameFromFiles(exported.value.files);
    expect(game.scenes.has("scene")).toBe(true);
    expect(game.fontFacetypeBytes.has("font")).toBe(false);
    expect(game.fontMsdfPng.has("font")).toBe(false);
    // MSDF text without an atlas draws Bitmap in the Font's own face.
    expect(game.fontBytes.has("font")).toBe(true);
    game.dispose!();
  });
  it("does not read the default Font's facetype for 3D Text without a Font", async () => {
    const scene = { ...createDefaultScene(), actors: [{ classId: "Actor", components: [{ classId: "Text3DComponent", properties: { text: "Hi" } }] }] };
    const exported = await exportGame({ platform: "web", bundleDebugger: false, startupSceneGuid: "scene", defaultFontGuid: "font", renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS), scripts: [], assets: [
      { guid: "scene", type: "Scene", sceneGuid: "scene", bytes: encoder.encode(JSON.stringify(scene)) },
      { guid: "font", type: "Font", name: "Body", sceneGuid: "scene", bytes: new Uint8Array([1]) },
      { guid: fontFacetypeExportGuid("font"), type: FONT_FACETYPE_EXPORT_TYPE, sceneGuid: "scene", bytes: encoder.encode("{}") },
    ] });
    if (!exported.ok) throw new Error(exported.error);
    const paths: string[] = [];
    const metadata = new Map([...exported.value.files].filter(([path]) => path === GAME_MANIFEST_FILE));
    const game = await loadGameFromFiles(metadata, { readFile: async path => { paths.push(path); return exported.value.files.get(path)!; } });
    expect(paths).not.toContain(exported.value.manifest.assets.find(asset => asset.guid === fontFacetypeExportGuid("font"))!.path);
    expect(game.fontFacetypeBytes.size).toBe(0);
    game.dispose!();
  });
  it("says that it needs HTTPS before it starts anything, where the browser keeps what checks its files from a plain HTTP page", () => {
    const start = vi.fn(() => "started");
    expect(onSecurePage(start)).toBe("started");
    vi.stubGlobal("crypto", {});
    try {
      expect(() => onSecurePage(start)).toThrow(
        "Browsers do not run this game over plain HTTP. Open its page over HTTPS, or at localhost to test it.",
      );
      expect(start).toHaveBeenCalledOnce();
    } finally { vi.unstubAllGlobals(); }
  });

  it("overlaps asset HTTP requests with a bounded pool", async () => {
    const result = await exportGame({ platform: "web", bundleDebugger: false, startupSceneGuid: "scene", renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS), scripts: [],
      assets: Array.from({ length: 15 }, (_, index) => ({ guid: `texture-${index}`, type: "Texture", startupRequired: true, sceneGuid: "scene", bytes: new Uint8Array([index]) })) });
    if (!result.ok) throw new Error(result.error);
    let active = 0;
    let peak = 0;
    const game = await loadGameFromHttp("https://game.example/", async (input, init) => {
      const path = new URL(String(input)).pathname.slice(1);
      const bytes = result.value.files.get(path);
      if (!bytes) return new Response(null, { status: 404 });
      const range = new Headers(init?.headers).get("Range");
      const match = range ? /^bytes=(\d+)-(\d+)$/.exec(range) : null;
      const isAsset = path.startsWith("assets/");
      if (isAsset) { active++; peak = Math.max(peak, active); }
      await Promise.resolve();
      if (isAsset) active--;
      return new Response(body(match ? bytes.subarray(Number(match[1]), Number(match[2]) + 1) : bytes), { status: match ? 206 : 200 });
    });
    expect(game.textureBytes.size).toBe(15);
    expect(await bytesOf(game.textureBytes.get("texture-14"))).toEqual(new Uint8Array([14]));
    expect(peak).toBeGreaterThan(1);
    expect(peak).toBeLessThanOrEqual(6);
  });
  it("stops oversized HTTP asset bodies at the catalog boundary and counts received bytes on failure", async () => {
    const exported = await exportGame({ platform: "web", bundleDebugger: false, startupSceneGuid: "scene", renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS), scripts: [], assets: [
      { guid: "scene", type: "Scene", sceneGuid: "scene", requiredDependencies: [], bytes: encoder.encode(JSON.stringify(createDefaultScene())) },
      { guid: "texture", type: "Texture", sceneGuid: "scene", bytes: new Uint8Array([1]) },
    ] });
    if (!exported.ok) throw new Error(exported.error);
    let cancelled = false;
    const assetPath = exported.value.manifest.assets.find(asset => asset.guid === "texture")!.path!;
    const game = await loadGameFromHttp("https://game.example/", async input => {
      const path = new URL(String(input)).pathname.slice(1);
      if (path === assetPath) return new Response(new ReadableStream<Uint8Array>({
        pull(controller) { controller.enqueue(new Uint8Array([1, 2])); },
        cancel() { cancelled = true; },
      }));
      return new Response(body(exported.value.files.get(path)));
    });
    const before = game.getReadMetrics!().actualBytesRead;
    await expect(game.acquireAssets!(["texture"], { consumer: "test", signal: new AbortController().signal })).rejects.toThrow(/texture.*byte length/i);
    expect(cancelled).toBe(true);
    expect(game.getReadMetrics!().actualBytesRead - before).toBe(2);
    expect(game.textureBytes.has("texture")).toBe(false);
    game.dispose!();
  });
  it.each([
    ["before its body, with what the browser says", () => { throw new TypeError("Failed to fetch"); }, 'Texture "Bricks" could not be downloaded (Failed to fetch).'],
    ["before its body, for no reason given", () => { throw new TypeError(""); }, 'Texture "Bricks" could not be downloaded.'],
    ["within its body", () => new Response(new ReadableStream({ pull(controller) { controller.error(new TypeError("network error")); } })), 'Texture "Bricks" could not be downloaded (network error).'],
    ["as the host refused it", () => new Response(null, { status: 403 }), /^Asset texture requested by test: Texture "Bricks" could not be downloaded: where the game is hosted, its data file \S+ was not handed out \(HTTP 403\)\.$/],
    ["as it ended short", () => new Response(new Uint8Array(0)), /Texture "Bricks" arrived incomplete: its data file \S+ ended after 0 of 1 bytes\.$/],
    ["at its start, whose length is wrong", () => {
      const response = new Response(new ReadableStream({ start(controller) { controller.error(new TypeError("network error")); } }), { headers: { "Content-Length": "9" } });
      return response;
    }, /Texture "Bricks" has a corrupt data file \S+ \(expected 1 bytes, received 9\)\.$/],
  ] as Array<[string, () => Response, string | RegExp]>)("names the asset whose download failed %s, and keeps a cancelled load a cancelled one", async (_when, fail, message) => {
    const exported = await exportGame({ platform: "web", bundleDebugger: false, startupSceneGuid: "scene", renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS), scripts: [], assets: [
      { guid: "scene", type: "Scene", sceneGuid: "scene", requiredDependencies: [], bytes: encoder.encode(JSON.stringify(createDefaultScene())) },
      { guid: "texture", type: "Texture", name: "Bricks", sceneGuid: "scene", bytes: new Uint8Array([1]) },
    ] });
    if (!exported.ok) throw new Error(exported.error);
    const texture = exported.value.manifest.assets.find(asset => asset.guid === "texture")!.path!;
    let cut: () => void = () => {};
    const game = await loadGameFromHttp("https://game.example/", async input => {
      const path = new URL(String(input)).pathname.slice(1);
      if (path === texture) { cut(); return fail(); }
      return new Response(body(exported.value.files.get(path)));
    });
    await expect(game.acquireAssets!(["texture"], { consumer: "test", signal: new AbortController().signal })).rejects.toThrow(message);
    const cancelled = new AbortController();
    cut = () => cancelled.abort(new Error("dropped"));
    await expect(game.acquireAssets!(["texture"], { consumer: "test", signal: cancelled.signal })).rejects.toMatchObject({ code: "cancelled" });
    game.dispose!();
  });
  it("loads prepared emission independently of visual texture bytes", async () => {
    const emission = await encodeAreaEmission(new Uint8Array(AREA_EMISSION_EDGE ** 2 * 4).fill(200), "a".repeat(64));
    const exported = await exportGame({ platform: "web", bundleDebugger: false, startupSceneGuid: "scene", renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS), scripts: [], assets: [
      { guid: "texture", type: "Texture", bytes: new Uint8Array([1, 2, 3]), startupRequired: true, sceneGuid: "scene" },
      { guid: areaEmissionExportGuid("texture"), type: AREA_EMISSION_EXPORT_TYPE, bytes: emission, startupRequired: true, sceneGuid: "scene" },
    ] });
    if (!exported.ok) throw new Error(exported.error);
    const game = await loadGameFromFiles(exported.value.files);
    expect(await bytesOf(game.textureBytes.get("texture"))).toEqual(new Uint8Array([1, 2, 3]));
    // The installed Blob is the bytes' only owner, identified by the revision the load verified (never hashed again).
    const revision = exported.value.manifest.assets.find((entry) => entry.guid === "texture")!.revision!;
    expect(installedAssetIdentity(game.textureBytes.get("texture")!)).toBe(revision);
    expect(game.payloads.get("texture")?.byteLength).toBe(0);
    expect(game.areaEmissions.get("texture")?.rgba.every((value) => value === 200)).toBe(true);
    emission[emission.length - 1] = 0;
    const corrupted = await exportGame({ platform: "web", bundleDebugger: false, startupSceneGuid: "scene", renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS), scripts: [], assets: [{ guid: areaEmissionExportGuid("texture"), type: AREA_EMISSION_EXPORT_TYPE, bytes: emission, startupRequired: true, sceneGuid: "scene" }] });
    if (!corrupted.ok) throw new Error(corrupted.error);
    await expect(loadGameFromFiles(corrupted.value.files)).rejects.toThrow(/corrupt/i);
  });
  it("loads a Class from its compiled script alone, with no file for the Class itself", async () => {
    const exported = await exportGame({ platform: "web", bundleDebugger: false, startupSceneGuid: "scene", renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      scripts: [{ assetGuid: "hero", classId: "Hero", source: "return {};", anchors: [], entryPoints: [] }],
      assets: [
        { guid: "scene", type: "Scene", sceneGuid: "scene", requiredDependencies: ["hero"], bytes: encoder.encode(JSON.stringify(createDefaultScene())) },
        { guid: "hero", type: "Class", sceneGuid: "scene", requiredDependencies: [], bytes: encoder.encode(JSON.stringify({ nodes: [{ id: "tick" }] })) },
      ] });
    if (!exported.ok) throw new Error(exported.error);
    const reads: string[] = [];
    const game = await loadGameFromHttp("https://game.example/", async input => {
      const path = new URL(String(input)).pathname.slice(1);
      reads.push(path);
      return new Response(body(exported.value.files.get(path)));
    });
    try {
      expect(game.scripts.map((script) => script.classId)).toEqual(["Hero"]);
      expect(game.payloads.get("hero")?.byteLength).toBe(0);
      const classEntry = exported.value.manifest.assets.find((entry) => entry.guid === "hero")!;
      expect(classEntry.path).toBeUndefined();
      expect(reads).toHaveLength(exported.value.manifest.assets.filter((entry) => entry.path).length + 1);
    } finally { game.dispose?.(); }
  });
  it("boots the packed startup scene guid, not a path", async () => {
    const scene = {
      ...createDefaultScene(),
      name: "Arena",
    };
    const packed = await exportGame({
      platform: "web",
      bundleDebugger: false,
      startupSceneGuid: "scene-guid-1",
      renderSettings: normalizeRenderSettings({
        ...DEFAULT_RENDER_PROJECT_SETTINGS,
        customResolution: true,
        width: 640,
        height: 360,
        blackBars: true,
      }),
      scripts: [],
      assets: [
        {
          guid: "scene-guid-1",
          type: "Scene",
          sceneGuid: "scene-guid-1",
          bytes: new TextEncoder().encode(JSON.stringify(scene)),
        },
      ],
      playerFiles: new Map([
        ["index.html", new TextEncoder().encode("<html></html>")],
        ["player.js", new TextEncoder().encode("void 0")],
      ]),
    });
    expect(packed.ok).toBe(true);
    if (!packed.ok) return;
    const loaded = await loadGameFromFiles(packed.value.files);
    expect(loaded.manifest.startupSceneGuid).toBe("scene-guid-1");
    expect(loaded.scenes.get("scene-guid-1")?.name).toBe("Arena");
    expect(loaded.manifest.render.width).toBe(640);
    expect(loaded).not.toHaveProperty("userInterfaces");
  });

  it("maps FontFacetype sidecar bytes onto fontFacetypeBytes by Font guid", async () => {
    const scene = { ...createDefaultScene(), name: "Arena" };
    const packed = await exportGame({
      platform: "web",
      bundleDebugger: false,
      startupSceneGuid: "scene-1",
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      scripts: [],
      assets: [
        {
          guid: "scene-1",
          type: "Scene",
          startupRequired: true, sceneGuid: "scene-1",
          bytes: new TextEncoder().encode(JSON.stringify(scene)),
        },
        {
          guid: "font-1",
          type: "Font",
          startupRequired: true, sceneGuid: "scene-1",
          name: "Display",
          bytes: new Uint8Array([1, 2]),
        },
        {
          guid: "font-facetype:font-1",
          type: "FontFacetype",
          startupRequired: true, sceneGuid: "scene-1",
          name: "Display Facetype",
          bytes: new Uint8Array([9, 8, 7]),
        },
      ],
      playerFiles: new Map([
        ["index.html", new TextEncoder().encode("<html></html>")],
        ["player.js", new TextEncoder().encode("void 0")],
      ]),
    });
    expect(packed.ok).toBe(true);
    if (!packed.ok) return;
    const loaded = await loadGameFromFiles(packed.value.files);
    expect(loaded.fontBytes.get("font-1")).toEqual(new Uint8Array([1, 2]));
    expect(loaded.fontFacetypeBytes.get("font-1")).toEqual(new Uint8Array([9, 8, 7]));
  });

  it("maps FontMsdf sidecar bytes onto fontMsdfJson and fontMsdfPng by Font guid", async () => {
    const scene = { ...createDefaultScene(), name: "Arena" };
    const packed = await exportGame({
      platform: "web",
      bundleDebugger: false,
      startupSceneGuid: "scene-1",
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      scripts: [],
      assets: [
        {
          guid: "scene-1",
          type: "Scene",
          startupRequired: true, sceneGuid: "scene-1",
          bytes: new TextEncoder().encode(JSON.stringify(scene)),
        },
        {
          guid: "font-1",
          type: "Font",
          startupRequired: true, sceneGuid: "scene-1",
          name: "Display",
          bytes: new Uint8Array([1, 2]),
        },
        {
          guid: "font-msdf:font-1",
          type: "FontMsdf",
          startupRequired: true, sceneGuid: "scene-1",
          name: "Display MSDF",
          bytes: new Uint8Array([9]),
        },
        {
          guid: "font-msdf-png:font-1",
          type: "FontMsdfAtlas",
          startupRequired: true, sceneGuid: "scene-1",
          name: "Display MSDF Atlas",
          bytes: new Uint8Array([8]),
        },
      ],
      playerFiles: new Map([
        ["index.html", new TextEncoder().encode("<html></html>")],
        ["player.js", new TextEncoder().encode("void 0")],
      ]),
    });
    expect(packed.ok).toBe(true);
    if (!packed.ok) return;
    const loaded = await loadGameFromFiles(packed.value.files);
    expect(loaded.fontMsdfJson.get("font-1")).toEqual(new Uint8Array([9]));
    expect(await bytesOf(loaded.fontMsdfPng.get("font-1"))).toEqual(new Uint8Array([8]));
  });

  it("peels packed Model payload so importScale reaches the player", async () => {
    const { encodePackedModelAsset } = await import("@haptic/assets");
    const glb = new Uint8Array([0x67, 0x6c, 0x54, 0x46, 1, 2, 3]);
    const packedModel = encodePackedModelAsset(
      {
        importScale: 4,
        materialSlots: [],
        skeletonGuid: null,
      },
      glb,
    );
    const packed = await exportGame({
      platform: "web",
      bundleDebugger: false,
      startupSceneGuid: "scene-1",
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      scripts: [],
      assets: [
        {
          guid: "scene-1",
          type: "Scene",
          startupRequired: true, sceneGuid: "scene-1",
          bytes: new TextEncoder().encode(JSON.stringify(createDefaultScene())),
        },
        {
          guid: "hero-model",
          type: "Model",
          startupRequired: true, sceneGuid: "scene-1",
          name: "Hero",
          bytes: packedModel,
        },
      ],
      playerFiles: new Map([
        ["index.html", new TextEncoder().encode("<html></html>")],
        ["player.js", new TextEncoder().encode("void 0")],
      ]),
    });
    expect(packed.ok).toBe(true);
    if (!packed.ok) return;
    const loaded = await loadGameFromFiles(packed.value.files);
    expect(await bytesOf(loaded.modelBytes.get("hero-model"))).toEqual(glb);
    // The GLB is part of the verified packed payload: its identity derives from that revision, and only its Blob holds it.
    const revision = packed.value.manifest.assets.find((entry) => entry.guid === "hero-model")!.revision!;
    expect(installedAssetIdentity(loaded.modelBytes.get("hero-model")!)).toBe(`${revision}:source`);
    expect(loaded.payloads.get("hero-model")?.byteLength).toBe(0);
    expect(loaded.modelPayloads.get("hero-model")?.importScale).toBe(4);
  });

  it.each(["Model", "Audio"] as const)("rejects a %s whose bytes are not a packed envelope", async (type) => {
    const packed = await exportGame({
      platform: "web",
      bundleDebugger: false,
      startupSceneGuid: "scene-1",
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      scripts: [],
      assets: [
        {
          guid: "scene-1",
          type: "Scene",
          startupRequired: true, sceneGuid: "scene-1",
          bytes: new TextEncoder().encode(JSON.stringify(createDefaultScene())),
        },
        {
          guid: "raw",
          type,
          startupRequired: true, sceneGuid: "scene-1",
          name: "Raw",
          bytes: new Uint8Array([0x67, 0x6c, 0x54, 0x46, 9]),
        },
      ],
    });
    if (!packed.ok) throw new Error(packed.error);
    await expect(loadGameFromFiles(packed.value.files)).rejects.toThrow(`Asset raw requested by the game's systems: ${type} "Raw" is not a packed ${type} asset.`);
  });

  it("loads packed SceneLayer documents onto the compositor library", async () => {
    const layer = { ...createDefaultSceneLayer(), name: "HUD" };
    const packed = await exportGame({
      platform: "web",
      bundleDebugger: false,
      startupSceneGuid: "scene-1",
      renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      scripts: [],
      assets: [
        {
          guid: "scene-1",
          type: "Scene",
          startupRequired: true, sceneGuid: "scene-1",
          bytes: new TextEncoder().encode(JSON.stringify(createDefaultScene())),
        },
        {
          guid: "hud",
          type: "SceneLayer",
          startupRequired: true, sceneGuid: "scene-1",
          name: "HUD",
          bytes: new TextEncoder().encode(JSON.stringify(layer)),
        },
      ],
      playerFiles: new Map([
        ["index.html", new TextEncoder().encode("<html></html>")],
        ["player.js", new TextEncoder().encode("void 0")],
      ]),
    });
    expect(packed.ok).toBe(true);
    if (!packed.ok) return;
    const loaded = await loadGameFromFiles(packed.value.files);
    expect(loaded.sceneLayers.get("hud")?.name).toBe("HUD");
    expect(loaded.manifest.assets.find((entry) => entry.guid === "hud")?.encoding).toBe(
      "json",
    );
  });
});

describe("demand-driven exported sources", () => {
  // `boot.test.ts` holds how far a character then travels by it.
  it("brings an Animation loaded on demand in with its root motion track as it is in the file, and the scale of each Model that can play it", async () => {
    const { encodePackedModelAsset } = await import("@haptic/assets");
    const rootMotion = { bone: "hips", track: { durationMs: 50, stepMs: 50, x: [0, 0.5], z: [0, -1], yaw: [0, 10] } };
    const exported = await exportGame({ platform: "web", bundleDebugger: false, startupSceneGuid: "scene", renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS), scripts: [], assets: [
      // The Scene names the Animation only as a Soft reference (Play Slot Animation's pin): it ships, unloaded.
      { guid: "scene", type: "Scene", sceneGuid: "scene", bytes: encoder.encode(JSON.stringify(createDefaultScene())), dependencies: ["throw"], requiredDependencies: [] },
      { guid: "throw", type: "Animation", sceneGuid: "scene", name: "Throw", requiredDependencies: ["model"],
        bytes: encoder.encode(JSON.stringify({ clipName: "Throw", modelGuid: "model", durationMs: 50, rootMotion })) },
      { guid: "model", type: "Model", sceneGuid: "scene", requiredDependencies: [],
        bytes: encodePackedModelAsset({ importScale: 2, materialSlots: [], skeletonGuid: null }, new Uint8Array([0x67, 0x6c, 0x54, 0x46])) },
    ] });
    if (!exported.ok) throw new Error(exported.error);
    const game = await loadGameFromFiles(exported.value.files);
    try {
      expect(packedContentFromGame(game).animClipCatalog.some((entry) => entry.guid === "throw")).toBe(false);
      const source = await game.acquireAssets!(["throw"], { consumer: "Play Slot Animation", signal: new AbortController().signal });
      // What the player publishes once the load settles: the track is the file's, and the Model that plays it scales it.
      const catalog = packedContentFromGame(game).animClipCatalog;
      expect(catalog.find((entry) => entry.guid === "throw")?.rootMotion).toEqual(rootMotion);
      expect(catalog.find((entry) => entry.guid === "model")?.importScale).toBe(2);
      source.release();
    } finally { game.dispose?.(); }
  });

  it("keeps deferred assets unread, shares source reads, and releases the last consumer", async () => {
    const scene = encoder.encode(JSON.stringify(createDefaultScene()));
    const exported = await exportGame({ platform: "web", bundleDebugger: false, startupSceneGuid: "a", renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS), scripts: [], assets: [
      { guid: "a", type: "Scene", sceneGuid: "a", bytes: scene, dependencies: ["b"], requiredDependencies: [] },
      { guid: "b", type: "Scene", sceneGuid: "b", bytes: scene, requiredDependencies: ["texture"] },
      { guid: "texture", type: "Texture", sceneGuid: "b", bytes: new Uint8Array([1, 2, 3]), requiredDependencies: [] },
    ] });
    if (!exported.ok) throw new Error(exported.error);
    const [pathA, pathB, texturePath] = exported.value.manifest.assets.map(asset => asset.path);
    const reads: string[] = [];
    const game = await loadGameFromHttp("https://offline.local/", async input => {
      const path = new URL(String(input)).pathname.slice(1);
      reads.push(path);
      const bytes = exported.value.files.get(path);
      return new Response(body(bytes), { status: bytes ? 200 : 404 });
    });
    try {
      expect(reads).toEqual(["game.json", pathA]);
      expect(game.scenes.has("b")).toBe(false);
      expect(game.textureBytes.size).toBe(0);
      const controller = new AbortController();
      const [first, second] = await Promise.all([game.acquireScene!("b", { consumer: "one", signal: controller.signal }), game.acquireScene!("b", { consumer: "two", signal: controller.signal })]);
      expect(reads.filter(path => path === pathB)).toHaveLength(1);
      expect(reads.filter(path => path === texturePath)).toHaveLength(1);
      first.release();
      expect(await bytesOf(game.textureBytes.get("texture"))).toEqual(new Uint8Array([1, 2, 3]));
      second.release();
      game.assets!.trim({ force: true });
      expect(game.scenes.has("b")).toBe(false);
      expect(game.textureBytes.size).toBe(0);
      expect(game.scenes.has("a")).toBe(true);
    } finally { game.dispose?.(); }
  });

  describe("a Scene load's progress", () => {
    /** Loads Scene `b` from a host that sends one of its files piece by piece, as the test asks. */
    async function loadingScene(assets: Parameters<typeof exportGame>[0]["assets"], heldGuid: string, content: Uint8Array) {
      const scene = encoder.encode(JSON.stringify(createDefaultScene()));
      const exported = await exportGame({ platform: "web", bundleDebugger: false, startupSceneGuid: "a", renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS), scripts: [], assets: [
        { guid: "a", type: "Scene", sceneGuid: "a", bytes: scene, dependencies: ["b"], requiredDependencies: [] },
        ...assets,
      ] });
      if (!exported.ok) throw new Error(exported.error);
      const heldPath = exported.value.manifest.assets.find((asset) => asset.guid === heldGuid)!.path;
      let pipe!: ReadableStreamDefaultController<Uint8Array>;
      const held = new ReadableStream<Uint8Array>({ start: (controller) => { pipe = controller; } });
      const reads: string[] = [];
      const game = await loadGameFromHttp("https://offline.local/", async input => {
        const path = new URL(String(input)).pathname.slice(1);
        reads.push(path);
        if (path === heldPath) return new Response(held, { status: 200 });
        const bytes = exported.value.files.get(path);
        return new Response(body(bytes), { status: bytes ? 200 : 404 });
      });
      const reported: number[] = [];
      const loading = game.acquireScene!("b", { consumer: "level", signal: new AbortController().signal, onProgress: ({ completed, total }) => reported.push(completed / total) });
      const settled = () => new Promise<void>((resolve) => setTimeout(resolve, 20));
      await vi.waitFor(() => expect(reads).toContain(heldPath));
      await settled();
      return { game, loading, reported, share: () => reported.at(-1)!, async send(from: number, to: number) {
        pipe.enqueue(content.slice(from * content.length, to * content.length));
        if (to === 1) pipe.close();
        await settled();
      } };
    }

    it("counts bytes as they arrive, so it moves within a large file and hardly for many small ones", async () => {
      const large = new Uint8Array(1_000_000);
      const small = Array.from({ length: 4 }, (_, index) => ({ guid: `small-${index}`, type: "Texture", sceneGuid: "b", bytes: new Uint8Array(1000 + index), requiredDependencies: [] }));
      const { game, loading, share, send } = await loadingScene([
        { guid: "b", type: "Scene", sceneGuid: "b", bytes: encoder.encode(JSON.stringify(createDefaultScene())), requiredDependencies: ["large", ...small.map((asset) => asset.guid)] },
        { guid: "large", type: "Texture", sceneGuid: "b", bytes: large, requiredDependencies: [] },
        ...small,
      ], "large", large);
      try {
        // The Scene and its four small Textures are here.
        expect(share()).toBeGreaterThan(0);
        expect(share()).toBeLessThan(0.05);
        await send(0, 0.5);
        expect(share()).toBeGreaterThan(0.45);
        expect(share()).toBeLessThan(0.55);
        await send(0.5, 1);
        (await loading).release();
        expect(share()).toBe(1);
      } finally { game.dispose?.(); }
    });

    it("expects a Font's own file before the Scene's text shows it is needed, so finding it does not stop the load's progress", async () => {
      const face = new Uint8Array(1_000_000).fill(7);
      const text = createText2DComponent("label-text");
      text.properties.fontAssetGuid = "face";
      const { game, loading, reported, share, send } = await loadingScene([
        { guid: "b", type: "Scene", sceneGuid: "b", bytes: encoder.encode(JSON.stringify({ ...createDefaultScene(), actors: [createActor("label", "Label", { components: [text] })] })), requiredDependencies: ["face"] },
        { guid: "face", type: "Font", sceneGuid: "b", bytes: face, requiredDependencies: [] },
      ], "face", face);
      try {
        // The documents are here, the Font is not.
        expect(share()).toBeLessThan(0.05);
        await send(0, 0.5);
        expect(share()).toBeGreaterThan(0.45);
        expect(share()).toBeLessThan(0.55);
        await send(0.5, 1);
        (await loading).release();
        expect(share()).toBe(1);
        expect(reported).toEqual([...reported].sort((left, right) => left - right));
      } finally { game.dispose?.(); }
    });
  });

  it("reads an updated build past a browser cache that holds the last one", async () => {
    const build = async (name: string) => {
      const scene = { ...createDefaultScene(), actors: [createActor("prop", name)] };
      const exported = await exportGame({ platform: "web", bundleDebugger: false, startupSceneGuid: "a", renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS), scripts: [], assets: [
        { guid: "a", type: "Scene", sceneGuid: "a", bytes: encoder.encode(JSON.stringify(scene)), requiredDependencies: ["texture"] },
        { guid: "texture", type: "Texture", sceneGuid: "a", bytes: new Uint8Array([1, 2, 3]), requiredDependencies: [] },
      ] });
      if (!exported.ok) throw new Error(exported.error);
      return exported.value.files;
    };
    // Every zipped file is dated 1980, so a browser may keep any answer for years without asking the host again.
    const cache = new Map<string, Uint8Array>();
    let downloads: string[] = [];
    const play = async (files: ReadonlyMap<string, Uint8Array>) => {
      downloads = [];
      const game = await loadGameFromHttp("https://game.example/", async (input, init) => {
        const url = String(input);
        let bytes = init?.cache === "no-cache" ? undefined : cache.get(url);
        if (!bytes) {
          bytes = files.get(new URL(url).pathname.slice(1));
          downloads.push(url);
          if (bytes) cache.set(url, bytes);
        }
        return new Response(body(bytes), { status: bytes ? 200 : 404 });
      });
      const name = game.scenes.get("a")!.actors[0]!.name;
      game.dispose?.();
      return name;
    };
    expect(await play(await build("Old"))).toBe("Old");
    expect(downloads).toHaveLength(3);
    expect(await play(await build("New"))).toBe("New");
    // The Texture did not change, so its cached file still serves.
    expect(downloads).toHaveLength(2);
  });

  it("does not publish a failed scene dependency, says when it forgets the failure, and permits a later retry", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const scene = encoder.encode(JSON.stringify(createDefaultScene()));
    const exported = await exportGame({ platform: "web", bundleDebugger: false, startupSceneGuid: "a", renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS), scripts: [], assets: [
      { guid: "a", type: "Scene", sceneGuid: "a", bytes: scene, requiredDependencies: [] },
      { guid: "b", type: "Scene", sceneGuid: "b", bytes: scene, requiredDependencies: ["texture"] },
      { guid: "texture", type: "Texture", sceneGuid: "b", bytes: new Uint8Array([1]), requiredDependencies: [] },
    ] });
    if (!exported.ok) throw new Error(exported.error);
    const texturePath = exported.value.manifest.assets[2]!.path;
    let missing = true;
    const game = await loadGameFromHttp("https://offline.local/", async input => {
      const path = new URL(String(input)).pathname.slice(1);
      const bytes = missing && path === texturePath ? undefined : exported.value.files.get(path);
      return new Response(body(bytes), { status: bytes ? 200 : 404 });
    });
    try {
      const request = { consumer: "stream", signal: new AbortController().signal };
      await expect(game.acquireScene!("b", request)).rejects.toThrow(/texture.*stream/);
      expect(game.scenes.has("b")).toBe(false);
      expect(game.assets.getLoadState("texture")).toBe("failed");
      const changed = vi.fn(() => game.assets.getLoadState("texture"));
      game.onSourcesChanged!(changed);
      await vi.advanceTimersByTimeAsync(3_000);
      expect(changed.mock.results).toEqual([{ type: "return", value: "unloaded" }]);
      missing = false;
      const source = await game.acquireScene!("b", request);
      expect(game.scenes.has("b")).toBe(true);
      source.release();
    } finally { game.dispose?.(); vi.useRealTimers(); }
  });

  it("keeps a released Scene's documents: entering it again reads, hashes, parses and normalizes none of them, and finds them pristine", async () => {
    const level = createDefaultScene();
    const sceneB = { ...level, name: "B", actors: [createActor("hero", "Hero")], settings: { ...level.settings, sceneLayers: [{ assetGuid: "hud", zOrder: 0, enabled: true }] } };
    // As stored: a plain Actor class and a world-only component, which the player repairs as it reads the layer.
    const hud = { name: "HUD", actors: [{ id: "banner", name: "Banner", classId: "Actor", components: [{ id: "save", classId: "SaveGameComponent", properties: {} }] }] };
    const json = (value: unknown) => encoder.encode(JSON.stringify(value));
    const exported = await exportGame({ platform: "web", bundleDebugger: false, startupSceneGuid: "a", renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS), scripts: [], assets: [
      { guid: "a", type: "Scene", sceneGuid: "a", bytes: json(createDefaultScene()), requiredDependencies: [] },
      { guid: "b", type: "Scene", sceneGuid: "b", bytes: json(sceneB), requiredDependencies: ["hud", "texture"] },
      { guid: "hud", type: "SceneLayer", sceneGuid: "b", bytes: json(hud), requiredDependencies: [] },
      { guid: "texture", type: "Texture", sceneGuid: "b", bytes: new Uint8Array([1, 2, 3]), requiredDependencies: [] },
    ] });
    if (!exported.ok) throw new Error(exported.error);
    const files = exported.value.files;
    const pathOf = (guid: string) => exported.value.manifest.assets.find(entry => entry.guid === guid)!.path!;
    const reads: string[] = [];
    const game = await loadGameFromFiles(new Map([[GAME_MANIFEST_FILE, files.get(GAME_MANIFEST_FILE)!]]), {
      readFile: async path => { reads.push(path); return files.get(path)!; },
    });
    let pristine: unknown;
    const visit = async () => {
      const source = await game.acquireScene!("b", { consumer: "level", signal: new AbortController().signal });
      const visited = { scene: source.scene, layer: game.sceneLayers.get("hud")! };
      pristine ??= structuredClone(visited);
      // A write to a kept document throws: the runtime plays from the published objects as they are, as the
      // in-process player does (a worker gets a structured clone).
      deepFreeze(visited);
      const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: visited.scene, playSceneGuid: "b", sceneLayerLibrary: { hud: visited.layer } });
      runtime.realizePlayWorld();
      runtime.createSceneLayer("hud", 1);
      runtime.start();
      for (let tick = 0; tick < 5; tick++) runtime.tick();
      expect(runtime.getWorld().getSceneLayers()).toHaveLength(2);
      runtime.stop();
      source.release();
      // Past the loader's retention: the released Scene's sources leave the loaded set.
      game.assets.trim({ force: true });
      expect(game.scenes.has("b")).toBe(false);
      expect(game.sceneLayers.has("hud")).toBe(false);
      return visited;
    };
    try {
      vi.mocked(normalizeScene).mockClear();
      vi.mocked(normalizeSceneLayer).mockClear();
      const first = await visit();
      expect(first.layer.actors).toMatchObject([{ id: "banner", classId: "SceneLayerActor", components: [] }]);
      expect(vi.mocked(normalizeScene).mock.calls).toHaveLength(1);
      expect(vi.mocked(normalizeSceneLayer).mock.calls).toHaveLength(1);
      const readsBefore = reads.length;
      const second = await visit();
      expect(second.scene).toBe(first.scene);
      expect(second.layer).toBe(first.layer);
      expect(second).toEqual(pristine);
      // Binary payloads are not kept: only the Texture is read (and verified) again.
      expect(reads.slice(readsBefore)).toEqual([pathOf("texture")]);
      expect(vi.mocked(normalizeScene).mock.calls).toHaveLength(1);
      expect(vi.mocked(normalizeSceneLayer).mock.calls).toHaveLength(1);
    } finally { game.dispose?.(); }
  });
});

it("cancels a cold offline scene before publication and ignores its late storage completion", async () => {
  const scene = encoder.encode(JSON.stringify(createDefaultScene()));
  const exported = await exportGame({ platform: "web", bundleDebugger: false, startupSceneGuid: "a", renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS), scripts: [], assets: [
    { guid: "a", type: "Scene", sceneGuid: "a", bytes: scene, requiredDependencies: [] },
    { guid: "b", type: "Scene", sceneGuid: "b", bytes: scene, requiredDependencies: ["texture"] },
    { guid: "texture", type: "Texture", sceneGuid: "b", bytes: new Uint8Array([7]), requiredDependencies: [] },
  ] });
  if (!exported.ok) throw new Error(exported.error);
  const files = exported.value.files;
  const texturePath = exported.value.manifest.assets[2]!.path;
  let finish!: (bytes: Uint8Array) => void;
  let began!: () => void;
  const started = new Promise<void>(resolve => { began = resolve; });
  let delayed = true;
  const game = await loadGameFromFiles(new Map([[GAME_MANIFEST_FILE, files.get(GAME_MANIFEST_FILE)!]]), {
    readFile: async path => {
      if (delayed && path === texturePath) { began(); return new Promise(resolve => { finish = resolve; }); }
      return files.get(path)!;
    },
  });
  try {
    const controller = new AbortController();
    const loading = game.acquireScene!("b", { consumer: "cancelled offline instance", signal: controller.signal });
    await started;
    controller.abort(new Error("Instance unloaded"));
    await expect(loading).rejects.toThrow(/cancel|unload/i);
    expect(game.scenes.has("b")).toBe(false);
    delayed = false;
    finish(new Uint8Array([7]));
    const current = await game.acquireScene!("b", { consumer: "replacement instance", signal: new AbortController().signal });
    expect(await bytesOf(game.textureBytes.get("texture"))).toEqual(new Uint8Array([7]));
    current.release();
    game.assets!.trim({ force: true });
    expect(game.payloads.has("b")).toBe(false);
    expect(game.payloads.has("texture")).toBe(false);
    expect(game.assets!.snapshot().entries.every(entry => entry.owners.every(owner => !owner.includes("cancelled offline instance")))).toBe(true);
  } finally { game.dispose?.(); }
});

it("rejects a corrupt deferred deployed file without reading it during startup and retries after repair", async () => {
  const scene = encoder.encode(JSON.stringify(createDefaultScene()));
  const exported = await exportGame({ platform: "web", bundleDebugger: false, startupSceneGuid: "a", renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS), scripts: [], assets: [
    { guid: "a", type: "Scene", sceneGuid: "a", bytes: scene, requiredDependencies: [] },
    { guid: "b", type: "Scene", sceneGuid: "b", bytes: scene, requiredDependencies: [] },
  ] });
  if (!exported.ok) throw new Error(exported.error);
  const files = exported.value.files;
  const pathB = exported.value.manifest.assets[1]!.path!;
  const valid = files.get(pathB)!;
  const corrupt = valid.slice(); corrupt[corrupt.length - 1] = corrupt[corrupt.length - 1]! ^ 1;
  files.set(pathB, corrupt);
  const game = await loadGameFromFiles(files);
  try {
    expect(game.scenes.has("b")).toBe(false);
    await expect(game.acquireScene!("b", { consumer: "offline stream", signal: new AbortController().signal })).rejects.toThrow(/corrupt revision/i);
    files.set(pathB, valid);
    const source = await game.acquireScene!("b", { consumer: "repaired stream", signal: new AbortController().signal });
    expect(source.scene).toEqual(game.scenes.get("a"));
    source.release();
  } finally { game.dispose?.(); }
});

it("names a deployed asset whose data file is missing by its name and path, without its guid", async () => {
  const scene = encoder.encode(JSON.stringify(createDefaultScene()));
  const exported = await exportGame({ platform: "web", bundleDebugger: false, startupSceneGuid: "a", renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS), scripts: [], assets: [
    { guid: "a", type: "Scene", sceneGuid: "a", bytes: scene, requiredDependencies: [] },
    { guid: "b", type: "Scene", sceneGuid: "b", bytes: scene, requiredDependencies: [], name: "Second", assetPath: "Levels/Second.hasset" },
  ] });
  if (!exported.ok) throw new Error(exported.error);
  const files = exported.value.files;
  const pathB = exported.value.manifest.assets[1]!.path!;
  files.delete(pathB);
  const game = await loadGameFromFiles(files);
  try {
    await expect(game.acquireScene!("b", { consumer: "offline stream", signal: new AbortController().signal }))
      .rejects.toThrow(/: Scene "Second" \(Levels\/Second\.hasset\) has no data file assets\/\S+\.bin in this export\.$/);
  } finally { game.dispose?.(); }
});

it("resolves direct stream URLs for exported streamed Audio under HTTP and loads sidecars without retaining audioBytes in memory", async () => {
  const { encodePackedAudioAsset } = await import("@haptic/assets");
  const { createGameAudioSourceLoader, createGameAudioStreamUrlResolver } = await import("./artifact");
  const scene = encoder.encode(JSON.stringify(createDefaultScene()));
  const mp3 = new Uint8Array([0x49, 0x44, 0x33, 0x04, 0x10, 0x20, 0x30]);
  const exported = await exportGame({
    platform: "web",
    bundleDebugger: false,
    startupSceneGuid: "scene",
    renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
    scripts: [],
    assets: [
      { guid: "scene", type: "Scene", sceneGuid: "scene", bytes: scene, dependencies: ["bgm"], requiredDependencies: [] },
      { guid: "bgm", type: "Audio", sceneGuid: "scene", bytes: encodePackedAudioAsset({ playbackMode: "streamed", loop: true }, mp3) },
    ],
  });
  if (!exported.ok) throw new Error(exported.error);

  // HTTP export resolves direct sidecar URL without fetching clip bytes.
  const httpGame = await loadGameFromFiles(exported.value.files, { baseUrl: "https://game.example/play/" });
  try {
    const resolveStreamUrl = createGameAudioStreamUrlResolver(httpGame);
    expect(resolveStreamUrl({ assetGuid: "bgm", chunkId: "source" })).toMatch(
      /^https:\/\/game\.example\/play\/assets\/stream-\d+-[0-9a-f]{12}\.mp3$/,
    );
  } finally {
    httpGame.dispose?.();
  }

  // In-memory export (no baseUrl) reads the sidecar bytes without retaining them in game.audioBytes.
  const memGame = await loadGameFromFiles(exported.value.files);
  try {
    const resolveStreamUrl = createGameAudioStreamUrlResolver(memGame);
    expect(resolveStreamUrl({ assetGuid: "bgm", chunkId: "source" })).toBeNull();
    const loadSource = createGameAudioSourceLoader(memGame);
    expect(await loadSource({ assetGuid: "bgm", chunkId: "source" })).toEqual(mp3);
    expect(memGame.audioBytes.size).toBe(0);
  } finally {
    memGame.dispose?.();
  }

  // Corrupted sidecar bytes fail streamRevisions verification.
  const bgmStreamPath = exported.value.manifest.assets.find((entry) => entry.guid === "bgm")!.streamClips!.source!;
  const corruptedFiles = new Map(exported.value.files);
  const badMp3 = mp3.slice();
  badMp3[badMp3.length - 1] = badMp3[badMp3.length - 1]! ^ 0xff;
  corruptedFiles.set(bgmStreamPath, badMp3);
  const corruptGame = await loadGameFromFiles(corruptedFiles);
  try {
    const loadSource = createGameAudioSourceLoader(corruptGame);
    await expect(loadSource({ assetGuid: "bgm", chunkId: "source" })).rejects.toThrow(/corrupt revision/i);
  } finally {
    corruptGame.dispose?.();
  }
});
