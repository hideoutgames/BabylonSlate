import { packagedZipMtime, SAFE_ZIP_MTIME } from "./zip-time";
import { err, ok, classIdForAssetPath, isClassAssetType, clampAudioScale, DEFAULT_LOOP_COUNT, normalizeSceneLayer, normalizeSceneSettings, sceneUsesProjectLut, normalizeSortingLayers, normalizeGarbageCollectionIntervalSeconds, normalizeMaxPhysicsStepsPerFrame, normalizePhysicsRate, normalizePlayFrameCap, normalizeRenderSettings, normalizeFocusNavigationSettings, normalizeSceneLayerPostProcessStack, renderEffectsAssetGuids, consoleCommandMetadataFromGraph, normalizeCollisionPresets, normalizeColorPalettes, isBuildPlatform, type PhysicsWorldKind, type Result } from "@haptic/core";
import { collectAssetDependencyMetadata, complexCollisionModelGuids, cookComplexCollision, dynamicNavMeshModelGuids, gltfGeometryDecodersReady, sceneLayerPostProcessAssetGuids, decodePackedAudioAsset, decodePackedModelAsset, encodePackedAudioAsset, mimeForAudioBytes, peekPackedAudioPayload, sha256Hex, textureSampler, type AssetDependencyClass } from "@haptic/assets";
import { zipSync } from "fflate";
import {
  DEFAULT_FILE_COUNT_FAIL,
  DEFAULT_FILE_COUNT_WARN,
  GAME_MANIFEST_FILE,
} from "./constants";
import { APP_ICON_FILE, APP_ICON_FILE_SIZE, appIconPng, brandPlayerIndexHtml } from "./app-icon";
import { selectPlayerRuntimeFiles } from "./player-files";
import { exportAssetForm, stripEditorOnlyFields } from "./export-asset-forms";
import { COMPLEX_COLLISION_EXPORT_TYPE, complexCollisionExportGuid, encodeComplexCollisionMesh } from "./complex-collision";
import type {
  ExportArtifact,
  ExportAssetBytes,
  ExportGameOptions,
  GameAssetIndexEntry,
  GameManifest,
} from "./types";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function countWarning(count: number, warn: number): string {
  return `Export file count ${count} exceeds the warning threshold of ${warn}.`;
}

function countError(count: number, fail: number): string {
  return `Export file count ${count} exceeds the limit of ${fail}.`;
}

function encodingFor(asset: ExportAssetBytes): "json" | "bytes" {
  return asset.encoding ?? (exportAssetForm(asset.type) === "json" ? "json" : "bytes");
}

function parseDocument(asset: ExportAssetBytes): unknown {
  try { return JSON.parse(decoder.decode(asset.bytes)); } catch { return undefined; }
}

type ParseDocument = (asset: ExportAssetBytes) => unknown;

/**
 * One export's parsed JSON documents by their bytes, so the passes that only read a document (physics worlds, the
 * Complex Collision scan, dependency metadata, editor-only field stripping) share one parse. `undefined` is an
 * unreadable document.
 */
function documentParser(): ParseDocument {
  const parsed = new WeakMap<Uint8Array, unknown>();
  return (asset) => {
    if (parsed.has(asset.bytes)) return parsed.get(asset.bytes);
    const document = parseDocument(asset);
    parsed.set(asset.bytes, document);
    return document;
  };
}

/**
 * Complex Collision sidecars (`HPCC`) for the Models this export's Scenes, Scene Layers and Classes simulate with Use
 * Complex Collision, cooked here exactly as the player cooked them at runtime, so a game never parses a GLB for its
 * collision. Each is a soft dependency of its Model: the player loads it only for a closure that needs it, or
 * when a Dynamic NavMesh asks for the Model as ground. A Model
 * whose geometry cannot be cooked (Draco compression, malformed data) ships none and gets a warning: it has no collision.
 */
function complexCollisionSidecars(assets: readonly ExportAssetBytes[], parse: ParseDocument): { sidecars: ExportAssetBytes[]; warnings: string[] } {
  const documents = assets.flatMap((asset) => asset.type === "Scene" || asset.type === "SceneLayer" || asset.type === "Class" || asset.type === "CompiledScript"
    ? [parse(asset)] : []);
  const collides = complexCollisionModelGuids(documents), ground = dynamicNavMeshModelGuids(documents);
  const sidecars: ExportAssetBytes[] = [];
  const warnings: string[] = [];
  for (const model of assets) {
    if (model.type !== "Model" || !(collides.has(model.guid) || ground.has(model.guid))) continue;
    const packed = decodePackedModelAsset(model.bytes);
    const { mesh, problem } = packed ? cookComplexCollision(packed.source, packed.payload) : { mesh: null, problem: null };
    if (problem) warnings.push(collides.has(model.guid)
      ? `Model ${model.name ?? model.guid} uses Use Complex Collision, but ${problem}. It has no collision in the game.`
      : `Model ${model.name ?? model.guid} can be ground for a Dynamic NavMesh, but ${problem}. Agents do not walk on or around it in the game.`);
    if (!mesh) continue;
    sidecars.push({ guid: complexCollisionExportGuid(model.guid), ownerGuid: model.guid, type: COMPLEX_COLLISION_EXPORT_TYPE,
      sceneGuid: model.sceneGuid, encoding: "bytes", bytes: encodeComplexCollisionMesh(mesh), requiredDependencies: [] });
  }
  return { sidecars, warnings };
}

/**
 * The assets as a game ships them (`EXPORT_ASSET_FORMS`): `omit` types and every edge to them are dropped, `catalog`
 * types keep their entry with no payload, and JSON documents lose their editor-only fields.
 */
function shipAssets(assets: readonly ExportAssetBytes[], parse: ParseDocument): ExportAssetBytes[] {
  const omitted = new Set(assets.flatMap((asset) => exportAssetForm(asset.type) === "omit" ? [asset.guid] : []));
  const kept = (refs: readonly string[] | undefined) => refs?.filter((ref) => !omitted.has(ref));
  return assets.flatMap((asset) => {
    if (omitted.has(asset.guid)) return [];
    const edges = { dependencies: kept(asset.dependencies), requiredDependencies: kept(asset.requiredDependencies) };
    const form = exportAssetForm(asset.type);
    if (form === "catalog") return [{ ...asset, ...edges, encoding: "bytes" as const, bytes: new Uint8Array(0) }];
    if (form !== "json" || encodingFor(asset) !== "json") return [{ ...asset, ...edges }];
    const document = parse(asset);
    const stripped = stripEditorOnlyFields(asset.type, document);
    return [{
      ...asset,
      ...edges,
      bytes: stripped === document ? asset.bytes : encoder.encode(JSON.stringify(stripped)),
      ...(stripped === document ? {} : { sha256: undefined }),
    }];
  });
}

/** Compile class id of a Class or Code asset: the compiled script's id, else its storage file stem. */
function classIdOf(asset: ExportAssetBytes): string | undefined {
  if (!isClassAssetType(asset.type)) return undefined;
  return asset.classId ?? (asset.assetPath ? classIdForAssetPath(asset.assetPath) : undefined);
}

function indexEntry(
  asset: ExportAssetBytes,
  extra: { path: string | undefined },
): GameAssetIndexEntry {
  return {
    guid: asset.guid,
    type: asset.type,
    encoding: encodingFor(asset),
    ...(asset.classId ? { classId: asset.classId } : {}),
    ...(asset.ownerGuid ? { ownerGuid: asset.ownerGuid } : {}),
    ...(asset.parentClass ? { parentClass: asset.parentClass } : {}),
    ...(asset.name ? { name: asset.name } : {}),
    ...(asset.assetPath ? { assetPath: asset.assetPath } : {}),
    ...(asset.consoleCommand ? { consoleCommand: asset.consoleCommand } : {}),
    ...(typeof asset.width === "number" &&
    asset.width > 0 &&
    typeof asset.height === "number" &&
    asset.height > 0
      ? { width: asset.width, height: asset.height }
      : {}),
    ...(typeof asset.pixelSize === "number" && asset.pixelSize > 0 ? { pixelSize: asset.pixelSize } : {}),
    ...(extra.path ? { path: extra.path } : {}),
  };
}

export function defaultPlayerIndexHtml(): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Game</title>
  <script src="./coi-serviceworker.js"></script>
  <style>
    html, body { margin: 0; height: 100%; background: #000; overflow: hidden; }
    #player-root { width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; }
    canvas { display: block; }
    #player-overlays { position: fixed; z-index: 40; top: max(12px, env(safe-area-inset-top)); left: max(12px, env(safe-area-inset-left)); right: max(12px, env(safe-area-inset-right)); bottom: max(12px, env(safe-area-inset-bottom)); display: flex; flex-direction: column; gap: 8px; pointer-events: none; }
    #player-stats { display: flex; flex-direction: column; min-height: 36px; }
    #player-hud { min-height: 0; }
    #player-error { position: fixed; inset: 0; z-index: 2147483647; box-sizing: border-box; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px; padding: 16px; background: #000; color: #fff; font: 12px/1.4 ui-monospace, monospace; text-align: center; overflow: auto; overflow-wrap: anywhere; user-select: text; -webkit-user-select: text; }
    #player-error[hidden] { display: none; }
    #player-error p { margin: 0; max-width: 100%; }
    #player-error button { min-height: 44px; padding: 0 16px; border: 1px solid #fff; border-radius: 0; background: #000; color: #fff; font: inherit; cursor: pointer; }
    #player-error button:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
    #player-error pre { box-sizing: border-box; width: 100%; max-height: 50vh; margin: 0; padding: 8px; border: 1px solid #fff; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; text-align: left; font: inherit; user-select: text; -webkit-user-select: text; }
  </style>
</head>
<body>
  <div id="player-root" data-testid="player-root">
    <canvas id="game" data-testid="player-canvas"></canvas>
    <div id="player-overlays">
      <div id="player-stats">
        <div id="player-hud" data-testid="player-hud" hidden></div>
      </div>
    </div>
    <div id="player-error" data-testid="player-error" role="alert" hidden></div>
  </div>
  <script type="module" src="./player.js"></script>
</body>
</html>
`;
}

/**
 * Replaces every `<link>` to a stylesheet in the export with that stylesheet
 * inline. A stylesheet no link names stays a real file.
 */
function inlineCssIntoIndex(files: Map<string, Uint8Array>): void {
  const htmlBytes = files.get("index.html");
  if (!htmlBytes) return;
  let html = decoder.decode(htmlBytes);
  for (const [path, bytes] of [...files.entries()]) {
    if (!path.endsWith(".css")) continue;
    const link = new RegExp(
      `<link[^>]*href=["'](?:\\.?/)?${path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}["'][^>]*>`,
      "gi",
    );
    // A literal `</style` in the stylesheet would close the inline element early.
    const style = `<style>${decoder.decode(bytes).replace(/<\/style/gi, "<\\/style")}</style>`;
    let inlined = false;
    html = html.replace(link, () => {
      inlined = true;
      return style;
    });
    if (inlined) files.delete(path);
  }
  files.set("index.html", encoder.encode(html));
}

/** Asset hashes in flight ahead of the asset being written. */
const HASH_CONCURRENCY = 8;

const SHA256_HEX_RE = /^[0-9a-f]{64}$/;

function extensionForAudioMime(mime: string): string {
  if (mime === "audio/mpeg") return "mp3";
  if (mime === "audio/ogg") return "ogg";
  if (mime === "audio/wav") return "wav";
  return "bin";
}

async function prepareExportedAsset(
  files: Map<string, Uint8Array>,
  asset: ExportAssetBytes,
  indexInExport: number,
): Promise<{
  bytes: Uint8Array;
  streamClips?: Record<string, string>;
  streamRevisions?: Record<string, string>;
}> {
  if (asset.type !== "Audio") return { bytes: asset.bytes };
  const packed = decodePackedAudioAsset(asset.bytes);
  if (!packed || packed.payload.playbackMode !== "streamed") return { bytes: asset.bytes };
  const streamClips: Record<string, string> = {};
  const streamRevisions: Record<string, string> = {};
  let extracted = 0;
  for (const [clipIndex, clip] of packed.payload.clips.entries()) {
    const clipBytes = packed.sources[clipIndex];
    if (!clipBytes || clipBytes.byteLength === 0) continue;
    const ext = extensionForAudioMime(mimeForAudioBytes(clipBytes));
    const clipHash = await sha256Hex(clipBytes);
    const suffix = packed.payload.clips.length > 1 ? `-${clipIndex}` : "";
    const streamPath = `assets/stream-${indexInExport}${suffix}-${clipHash.slice(0, 12)}.${ext}`;
    files.set(streamPath, clipBytes);
    streamClips[clip.chunkId] = streamPath;
    streamRevisions[clip.chunkId] = clipHash;
    extracted += 1;
  }
  if (extracted === 0) return { bytes: asset.bytes };
  return {
    bytes: encodePackedAudioAsset(packed.payload, []),
    streamClips,
    streamRevisions,
  };
}

async function writeAssetFiles(
  files: Map<string, Uint8Array>,
  assets: readonly ExportAssetBytes[],
): Promise<GameAssetIndexEntry[]> {
  const index: GameAssetIndexEntry[] = [];
  const prepared = await Promise.all(
    assets.map((asset, indexInExport) => prepareExportedAsset(files, asset, indexInExport)),
  );
  // Hashes overlap, but each entry is still written and awaited in asset order,
  // so the first failing asset is the one that fails the export.
  const hashes: Promise<string>[] = [];
  for (const [indexInExport, asset] of assets.entries()) {
    while (hashes.length < Math.min(assets.length, indexInExport + HASH_CONCURRENCY)) {
      const targetIndex = hashes.length;
      const targetAsset = assets[targetIndex]!;
      const targetBytes = prepared[targetIndex]!.bytes;
      const knownSha =
        targetBytes === targetAsset.bytes &&
        typeof targetAsset.sha256 === "string" &&
        SHA256_HEX_RE.test(targetAsset.sha256)
          ? targetAsset.sha256
          : null;
      const hash = knownSha ? Promise.resolve(knownSha) : sha256Hex(targetBytes);
      // An abandoned hash must not surface as an unhandled rejection.
      hash.catch(() => {});
      hashes.push(hash);
    }
    const entryBytes = prepared[indexInExport]!.bytes;
    const streamClips = prepared[indexInExport]!.streamClips;
    const streamRevisions = prepared[indexInExport]!.streamRevisions;
    // Asset IDs include namespaced sidecars (for example area-emission:guid).
    // Keep IDs in the manifest and use portable, collision-free file names.
    // An entry with no payload (a catalog-only type, a Font without a source file) gets no file.
    // The revision in the name gives changed data a new URL, so a browser never serves an updated game its old data.
    const revision = await hashes[indexInExport]!;
    const path = entryBytes.byteLength > 0 ? `assets/data-${indexInExport}-${revision.slice(0, 12)}.bin` : undefined;
    if (path) files.set(path, entryBytes);
    index.push({ ...indexEntry(asset, { path }), byteLength: entryBytes.byteLength, revision,
      dependencies: [...(asset.dependencies ?? [])], requiredDependencies: [...(asset.requiredDependencies ?? [])],
      ...(asset.startupRequired ? { startupRequired: true } : {}),
      ...(streamClips ? { streamClips } : {}),
      ...(streamRevisions ? { streamRevisions } : {}),
    });
  }
  return index;
}

/**
 * An exported Scene Layer gets a Rapier 2D world only with Enable Physics, read
 * as the player reads it. An unreadable layer payload keeps Rapier.
 */
function enablesSceneLayerPhysics(asset: ExportAssetBytes, parse: ParseDocument): boolean {
  if (asset.type !== "SceneLayer" || encodingFor(asset) !== "json") return false;
  const document = parse(asset);
  if (document === undefined) return true;
  try {
    return normalizeSceneLayer(document).settings.physicsEnabled;
  } catch {
    return true;
  }
}

/**
 * An exported Scene's Physics World, read as the player reads it. The game cannot load an unreadable Scene, so that
 * one needs no engine.
 */
function scenePhysicsWorld(asset: ExportAssetBytes, parse: ParseDocument): PhysicsWorldKind | null {
  if (asset.type !== "Scene" || encodingFor(asset) !== "json") return null;
  const document = parse(asset);
  if (!document || typeof document !== "object") return null;
  const { settings, viewportMode } = document as { settings?: unknown; viewportMode?: unknown };
  return normalizeSceneSettings(settings, viewportMode === "2d" ? "2d" : "3d").physicsWorld;
}

/**
 * Every world the game can simulate: the one it starts with, each exported Scene's (Change Scene replaces the main
 * world with one of the new Scene's kind) and 2D for the Scene Layers that enable physics.
 */
function exportedPhysicsWorlds(startupWorld: PhysicsWorldKind, assets: readonly ExportAssetBytes[], parse: ParseDocument): Set<PhysicsWorldKind> {
  const worlds = new Set<PhysicsWorldKind>([startupWorld]);
  for (const asset of assets) {
    const world = enablesSceneLayerPhysics(asset, parse) ? "2d" : scenePhysicsWorld(asset, parse);
    if (world) worlds.add(world);
  }
  return worlds;
}

function dependencyCatalog(assets: readonly ExportAssetBytes[], parse: ParseDocument): ExportAssetBytes[] {
  const byId = new Map(assets.map(asset => [asset.guid, asset]));
  // An unreadable document has no metadata here; the player reports corrupt requested payloads.
  const document = (asset: ExportAssetBytes) => {
    if (encodingFor(asset) !== "json") return undefined;
    const value = parse(asset);
    return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
  };
  const classes: AssetDependencyClass[] = assets.filter(asset => isClassAssetType(asset.type)).map(asset => {
    const payload = document(asset);
    return { guid: asset.guid, classId: classIdOf(asset) ?? asset.guid, parentClassId: asset.parentClass,
      members: Array.isArray(payload?.members) ? payload.members as AssetDependencyClass["members"] : undefined,
      requiredVariableNames: asset.requiredVariableNames };
  });
  const definitionFields = (guid: string): readonly unknown[] | undefined => {
    const asset = byId.get(guid);
    const fields = asset && ["DataDefinition", "Structure"].includes(asset.type) ? document(asset)?.fields : undefined;
    return Array.isArray(fields) ? fields : undefined;
  };
  for (const definition of classes) {
    const payload = document(byId.get(definition.guid)!);
    if (!definition.requiredVariableNames && payload) definition.requiredVariableNames = collectAssetDependencyMetadata("Class", payload, {
      classes, parentClass: definition.parentClassId, definitionFields,
    }).requiredVariableNames;
  }
  const sidecars = new Map<string, string[]>();
  const requiredSidecars = new Map<string, string[]>();
  for (const asset of assets) {
    const separator = asset.guid.indexOf(":");
    if (separator < 0) continue;
    const owner = asset.ownerGuid ?? asset.guid.slice(separator + 1);
    if (!byId.has(owner)) continue;
    for (const map of asset.type === COMPLEX_COLLISION_EXPORT_TYPE ? [sidecars] : [sidecars, requiredSidecars]) {
      const list = map.get(owner) ?? [];
      list.push(asset.guid);
      map.set(owner, list);
    }
  }
  // The first Class naming a ref by guid or class id, as a front-to-back search would find it.
  const classByRef = new Map<string, AssetDependencyClass>();
  for (const entry of classes) for (const ref of [entry.guid, entry.classId]) if (!classByRef.has(ref)) classByRef.set(ref, entry);
  return assets.map(asset => {
    let required = asset.requiredDependencies;
    let dependencies = asset.dependencies;
    let classReferences = asset.classReferences;
    let requiredClassReferences = asset.requiredClassReferences;
    if (!required) {
      let payload: unknown;
      if (asset.type === "Model") payload = decodePackedModelAsset(asset.bytes)?.payload;
      else if (asset.type === "Audio") payload = peekPackedAudioPayload(asset.bytes);
      else payload = document(asset);
      if (payload && typeof payload === "object" && !Array.isArray(payload)) {
        const metadata = collectAssetDependencyMetadata(asset.type, payload as Record<string, unknown>, {
          dependencies, classes, definitionFields, parentClass: asset.parentClass,
        });
        required = metadata.requiredDependencies;
        dependencies = metadata.dependencies;
        classReferences = metadata.classReferences;
        requiredClassReferences = metadata.requiredClassReferences;
      }
    }
    const unique = (refs: readonly string[]) => [...new Set(refs)];
    const resolveClasses = (refs: readonly string[] = []) => refs.flatMap(ref => {
      const match = classByRef.get(ref);
      return match ? [match.guid] : [];
    });
    const consoleCommand = asset.consoleCommand ?? (asset.type === "Class" ? consoleCommandMetadataFromGraph(document(asset)) : undefined);
    return { ...asset, consoleCommand, dependencies: unique([...(dependencies ?? []), ...resolveClasses(classReferences), ...(sidecars.get(asset.guid) ?? [])]),
      requiredDependencies: unique([...(required ?? []), ...resolveClasses(requiredClassReferences), ...(asset.type === "Font" ? [] : requiredSidecars.get(asset.guid) ?? [])]) };
  });
}

export async function exportGame(
  options: ExportGameOptions,
): Promise<Result<ExportArtifact, string>> {
  const warnAt = options.fileCountWarn ?? DEFAULT_FILE_COUNT_WARN;
  const failAt = options.fileCountFail ?? DEFAULT_FILE_COUNT_FAIL;
  const gameInstanceClass = options.gameInstanceClass?.trim() || undefined;
  const files = new Map<string, Uint8Array>();
  const parse = documentParser();

  if (options.playerFiles) {
    for (const [path, bytes] of selectPlayerRuntimeFiles(options.playerFiles, {
      physicsWorlds: exportedPhysicsWorlds(options.physicsWorld ?? "3d", options.assets, parse),
      platform: options.platform,
      includePreviewDiagnostics: options.includePreviewDiagnostics === true && options.bundleDebugger,
      bundleDebugger: options.bundleDebugger,
    })) {
      files.set(path, bytes);
    }
  }
  const page = files.get("index.html");
  files.set("index.html", encoder.encode(brandPlayerIndexHtml(page ? decoder.decode(page) : defaultPlayerIndexHtml(), {
    title: options.displayName ?? options.project?.name ?? "", icon: options.appIcon !== undefined,
  })));
  if (options.appIcon) files.set(APP_ICON_FILE, appIconPng(options.appIcon, APP_ICON_FILE_SIZE));

  // Compiled Class code ships as required sidecars of its owning asset, each
  // independently addressed like any other source.
  const scriptByAsset = new Map(options.scripts.map(script => [script.assetGuid, script]));
  const sourceAssets: ExportAssetBytes[] = options.assets.map(asset => {
    const script = scriptByAsset.get(asset.guid);
    return script && isClassAssetType(asset.type) ? { ...asset, classId: script.classId, parentClass: script.parentClassId ?? asset.parentClass,
      consoleCommand: script.command ?? asset.consoleCommand } : asset;
  });
  for (const script of options.scripts) {
    const owner = sourceAssets.find(asset => asset.guid === script.assetGuid);
    if (!owner) return err(`Compiled script ${script.classId} has no exported asset ${script.assetGuid}.`);
    sourceAssets.push({ guid: `script:${script.assetGuid}:${encodeURIComponent(script.classId)}`, ownerGuid: script.assetGuid, type: "CompiledScript", classId: script.classId,
      sceneGuid: owner.sceneGuid, encoding: "json", bytes: encoder.encode(JSON.stringify(script)), requiredDependencies: [] });
  }
  // The cook decodes meshopt geometry synchronously once the decoder has loaded.
  await gltfGeometryDecodersReady();
  const complexCollision = complexCollisionSidecars(sourceAssets, parse);
  sourceAssets.push(...complexCollision.sidecars);

  // Project-level assets Play reads from its first frame: the LUT and the Scene Layer post-processing passes.
  const projectAssetGuids = new Set([...renderEffectsAssetGuids(options.renderSettings?.effects),
    ...sceneLayerPostProcessAssetGuids(options.sceneLayerPostProcessStack)]);
  const projectLut = options.renderSettings?.effects?.colorGrading.lutTextureGuid;
  const prepared = dependencyCatalog(sourceAssets, parse).map(asset => ({ ...asset,
    ...(projectLut && asset.type === "Scene" && sceneUsesProjectLut(parse(asset)) ? {
      dependencies: [...new Set([...(asset.dependencies ?? []), projectLut])],
      requiredDependencies: [...new Set([...(asset.requiredDependencies ?? []), projectLut])],
    } : {}),
    startupRequired: asset.startupRequired || projectAssetGuids.has(asset.guid) || asset.guid === options.audioMixerGuid ||
      (!!gameInstanceClass && classIdOf(asset) === gameInstanceClass) || asset.type === "InputAction" || asset.type === "InputAxis",
  }));
  // Every asset is its own immutable file. A ZIP is only the delivery
  // container; static hosts serve the files independently.
  const index = await writeAssetFiles(files, shipAssets(prepared, parse));

  inlineCssIntoIndex(files);

  const manifest: GameManifest = {
    assetCatalogVersion: 1,
    ...(options.saveGame ? { saveGame: structuredClone(options.saveGame) } : {}),
    project: { name: options.project?.name ?? "", version: options.project?.version ?? "", buildNumber: options.project?.buildNumber ?? 1 },
    ...(options.inputAssets !== undefined ? { inputAssets: structuredClone(options.inputAssets) } : {}),
    focusNavigation: normalizeFocusNavigationSettings(options.focusNavigation),
    sceneLayerPostProcessStack: normalizeSceneLayerPostProcessStack(options.sceneLayerPostProcessStack),
    startupSceneGuid: options.startupSceneGuid,
    ...(options.defaultFontGuid ? { defaultFontGuid: options.defaultFontGuid } : {}),
    globalFallback: normalizeGlobalFallback(options.globalFallback),
    ...(gameInstanceClass ? { gameInstanceClass } : {}),
    ...(options.audioMixerGuid?.trim()
      ? { audioMixerGuid: options.audioMixerGuid.trim() }
      : {}),
    occlusionEnabled: options.occlusionEnabled !== false,
    reverbWetScale: clampAudioScale(options.reverbWetScale, 1),
    reverbDecayScale: clampAudioScale(options.reverbDecayScale, 1),
    reverbDampingScale: clampAudioScale(options.reverbDampingScale, 1),
    bundleDebugger: options.bundleDebugger,
    render: normalizeRenderSettings(options.renderSettings),
    playFrameCap: normalizePlayFrameCap(options.playFrameCap),
    garbageCollectionIntervalSeconds: normalizeGarbageCollectionIntervalSeconds(options.garbageCollectionIntervalSeconds),
    physicsRate: normalizePhysicsRate(options.physicsRate),
    maxPhysicsStepsPerFrame: normalizeMaxPhysicsStepsPerFrame(options.maxPhysicsStepsPerFrame),
    touchMinTargetPx:
      typeof options.touchMinTargetPx === "number" &&
      options.touchMinTargetPx > 0
        ? options.touchMinTargetPx
        : 44,
    pixelsPerUnit:
      typeof options.pixelsPerUnit === "number" && options.pixelsPerUnit > 0
        ? options.pixelsPerUnit
        : 100,
    pixelPerfect: options.pixelPerfect === true,
    nearestTextures: options.nearestTextures === true,
    ...textureSamplerField(options.textureSamplers, new Set(index.map(({ guid }) => guid))),
    sortingLayers: normalizeSortingLayers(options.sortingLayers),
    physicsWorld: options.physicsWorld ?? "3d",
    platform: options.platform,
    collisionPresets: normalizeCollisionPresets(options.collisionPresets),
    colorPalettes: normalizeColorPalettes(options.colorPalettes),
    ...(options.extensionLibraries?.length ? { extensionLibraries: structuredClone([...options.extensionLibraries]) } : {}),
    assets: index,
    ...(options.bundleDebugger
      ? {
          infiniteLoopDetection: options.infiniteLoopDetection !== false,
          loopCount:
            typeof options.loopCount === "number" &&
            Number.isFinite(options.loopCount) &&
            options.loopCount >= 1
              ? Math.round(options.loopCount)
              : DEFAULT_LOOP_COUNT,
        }
      : {}),
  };
  // Only a web host's files are kept by browsers: the shells serve theirs by path, and a Preview Build runs in the editor's page.
  if (options.platform === "web" && options.includePreviewDiagnostics !== true) {
    manifest.buildId = await webBuildId(files, manifest);
    files.set("index.html", encoder.encode(versionPageFiles(decoder.decode(files.get("index.html")!), files, manifest.buildId)));
  }
  files.set(GAME_MANIFEST_FILE, encoder.encode(`${JSON.stringify(manifest)}\n`));

  const fileCount = files.size;
  if (fileCount > failAt) {
    return err(countError(fileCount, failAt));
  }
  const warnings: string[] = [...complexCollision.warnings];
  if (fileCount > warnAt) {
    warnings.push(countWarning(fileCount, warnAt));
  }

  return ok({ files, fileCount, warnings, manifest, ...(options.appIcon ? { appIcon: options.appIcon } : {}) });
}

/** A hash of the package's content: every file's name and bytes, with `game.json` as it is before it holds this. */
async function webBuildId(files: ReadonlyMap<string, Uint8Array>, manifest: GameManifest): Promise<string> {
  const paths = [...files.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const lines = await Promise.all(paths.map(async (path) => `${path} ${await sha256Hex(files.get(path)!)}`));
  return (await sha256Hex(encoder.encode([...lines, JSON.stringify(manifest)].join("\n")))).slice(0, 12);
}

/**
 * The page's own files, such as `player.js`, by the build id. The service worker keeps its plain address, which is
 * what a browser knows a worker by; browsers ask the host for it again by themselves.
 */
function versionPageFiles(html: string, files: ReadonlyMap<string, Uint8Array>, buildId: string): string {
  return html.replace(/(<(?:script|link)\b[^>]*?\s(?:src|href)=["'])\.\/([^"'?#]+)(["'])/gi, (tag, before: string, path: string, quote: string) =>
    files.has(path) && path !== "coi-serviceworker.js" ? `${before}./${path}?v=${buildId}${quote}` : tag);
}

export { SAFE_ZIP_MTIME };

export function zipFileMap(files: ReadonlyMap<string, Uint8Array>): Uint8Array {
  const record: Record<string, Uint8Array> = {};
  for (const [path, data] of [...files.entries()].sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    record[path] = data;
  }
  return zipSync(record, { level: 6, mtime: packagedZipMtime() });
}

const OUTDATED_MANIFEST = "rebuild this game with the current exporter.";

/** The Global Fallback CSS family, `sans-serif` when missing or blank, as Project Settings normalizes it. */
function normalizeGlobalFallback(value: unknown): string {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : "sans-serif";
}


/** The manifest's `textureSamplers`: those of the Textures the game holds (`packed`), and no field without one. */
function textureSamplerField(samplers: unknown, packed?: ReadonlySet<string>): Pick<GameManifest, "textureSamplers"> {
  const kept = Object.entries(samplers && typeof samplers === "object" ? samplers : {}).flatMap(([guid, stored]) => {
    const sampler = !packed || packed.has(guid) ? textureSampler(stored) : null;
    return sampler ? [[guid, sampler] as const] : [];
  }).sort(([a], [b]) => a < b ? -1 : 1);
  return kept.length ? { textureSamplers: Object.fromEntries(kept) } : {};
}

/** Fields `exportGame` always writes; a manifest without one predates the current exporter. */
const REQUIRED_MANIFEST_FIELDS = [
  "project", "focusNavigation", "sceneLayerPostProcessStack", "startupSceneGuid", "globalFallback", "occlusionEnabled", "reverbWetScale", "reverbDecayScale",
  "reverbDampingScale", "bundleDebugger", "render", "playFrameCap", "garbageCollectionIntervalSeconds", "physicsRate", "maxPhysicsStepsPerFrame", "touchMinTargetPx", "pixelsPerUnit",
  "pixelPerfect", "nearestTextures", "sortingLayers", "physicsWorld", "platform", "collisionPresets", "colorPalettes", "assets",
] as const satisfies readonly (keyof GameManifest)[];
const DEBUGGER_MANIFEST_FIELDS = ["infiniteLoopDetection", "loopCount"] as const satisfies readonly (keyof GameManifest)[];

export function parseGameManifest(source: string): GameManifest {
  const parsed = JSON.parse(source) as GameManifest;
  if (parsed.assetCatalogVersion !== 1) throw new Error(`Unsupported asset catalog version; ${OUTDATED_MANIFEST}`);
  const missing = [...REQUIRED_MANIFEST_FIELDS, ...(parsed.bundleDebugger === true ? DEBUGGER_MANIFEST_FIELDS : [])]
    .filter(field => parsed[field] === undefined || parsed[field] === null);
  if (missing.length > 0) throw new Error(`game.json has no ${missing.join(", ")}; ${OUTDATED_MANIFEST}`);
  const project: unknown = parsed.project;
  const buildNumber = (project as { buildNumber?: unknown } | null)?.buildNumber;
  if (!project || typeof project !== "object" || typeof (project as { name?: unknown }).name !== "string" ||
    typeof (project as { version?: unknown }).version !== "string" ||
    typeof buildNumber !== "number" || !Number.isSafeInteger(buildNumber) || buildNumber < 1) {
    throw new Error(`game.json has no project name, version and build number; ${OUTDATED_MANIFEST}`);
  }
  if (!isBuildPlatform(parsed.platform)) throw new Error(`game.json names no known platform; ${OUTDATED_MANIFEST}`);
  const sortingLayers: unknown = parsed.sortingLayers;
  if (!Array.isArray(sortingLayers) || sortingLayers.length === 0 || !sortingLayers.every(layer => typeof layer === "string")) {
    throw new Error(`game.json has no sorting layers; ${OUTDATED_MANIFEST}`);
  }
  const gameInstanceClass =
    typeof parsed.gameInstanceClass === "string" &&
    parsed.gameInstanceClass.trim()
      ? parsed.gameInstanceClass.trim()
      : undefined;
  const audioMixerGuid =
    typeof parsed.audioMixerGuid === "string" && parsed.audioMixerGuid.trim()
      ? parsed.audioMixerGuid.trim()
      : undefined;
  const bundleDebugger = parsed.bundleDebugger === true;
  const collisionPresets = normalizeCollisionPresets(parsed.collisionPresets);
  return {
    ...parsed,
    render: normalizeRenderSettings(parsed.render),
    focusNavigation: normalizeFocusNavigationSettings(parsed.focusNavigation),
    sceneLayerPostProcessStack: normalizeSceneLayerPostProcessStack(parsed.sceneLayerPostProcessStack),
    playFrameCap: normalizePlayFrameCap(parsed.playFrameCap),
    garbageCollectionIntervalSeconds: normalizeGarbageCollectionIntervalSeconds(parsed.garbageCollectionIntervalSeconds),
    physicsRate: normalizePhysicsRate(parsed.physicsRate),
    maxPhysicsStepsPerFrame: normalizeMaxPhysicsStepsPerFrame(parsed.maxPhysicsStepsPerFrame),
    project: { name: parsed.project!.name, version: parsed.project!.version, buildNumber: parsed.project!.buildNumber },
    globalFallback: normalizeGlobalFallback(parsed.globalFallback),
    ...(gameInstanceClass ? { gameInstanceClass } : {}),
    ...(audioMixerGuid ? { audioMixerGuid } : {}),
    occlusionEnabled: parsed.occlusionEnabled !== false,
    reverbWetScale: clampAudioScale(parsed.reverbWetScale, 1),
    reverbDecayScale: clampAudioScale(parsed.reverbDecayScale, 1),
    reverbDampingScale: clampAudioScale(parsed.reverbDampingScale, 1),
    bundleDebugger,
    pixelsPerUnit:
      typeof parsed.pixelsPerUnit === "number" && parsed.pixelsPerUnit > 0
        ? parsed.pixelsPerUnit
        : 100,
    touchMinTargetPx:
      typeof parsed.touchMinTargetPx === "number" && parsed.touchMinTargetPx > 0
        ? parsed.touchMinTargetPx
        : 44,
    pixelPerfect: parsed.pixelPerfect === true,
    nearestTextures: parsed.nearestTextures === true,
    ...textureSamplerField(parsed.textureSamplers),
    sortingLayers: [...sortingLayers],
    collisionPresets,
    colorPalettes: normalizeColorPalettes(parsed.colorPalettes),
    ...(bundleDebugger
      ? {
          infiniteLoopDetection: parsed.infiniteLoopDetection !== false,
          loopCount:
            typeof parsed.loopCount === "number" &&
            Number.isFinite(parsed.loopCount) &&
            parsed.loopCount >= 1
              ? Math.round(parsed.loopCount)
              : DEFAULT_LOOP_COUNT,
        }
      : {
          infiniteLoopDetection: undefined,
          loopCount: undefined,
        }),
  };
}
