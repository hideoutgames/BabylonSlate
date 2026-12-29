/**
 * The content checks of a Scene, Scene Layer or Timeline Clip asset and of the raw documents the game reads: one
 * producer per document for Compiler Results (the open document, `compiler-results-panel.tsx`) and for Play (every
 * document Play prepares, `play-content-service.ts` `checkPlayContent`), so the two report the same rows with the same
 * severity. A Scene's or Scene Layer's rows: its Timeline Clips' Custom Event Track names, the clips' names within
 * their Timeline Asset, tracks that cannot animate, placed actors', components' and Actor Switcher entries' Class
 * variable values, and the Enum and Structure values its Timeline keys and event tracks hold. A Timeline Clip asset's:
 * its Timeline Asset, proxies and tracks, and its stored values. Every other raw document: its stored values.
 */
import { isClassAssetType, normalizeTimelineClipAsset, normalizeTimelineClips, type SerializedActor, type SerializedScene } from "@haptic/core";
import type { Diagnostic } from "@haptic/scripting";
import { classVariableValueDiagnostics, type ClassVariableValueContext } from "./class-variable-value-diagnostics";
import type { IndexedAsset } from "@haptic/assets";
import { classParentLookup } from "./class-asset-lookup";
import { collectClassGraphsForPalette } from "./logic-graph-document";
import { runtimeValueContextKey, type RuntimeValueContext } from "./runtime-document-values";
import { projectTimelineClips, type ProjectTimelineClip } from "./timeline-asset-index";
import { classIdForGraphPath } from "../services/script-compiler";
import { timelineClipAssetDiagnostics, timelineClipBindingDiagnostics, timelineClipDiagnostics, timelineTrackDiagnostics } from "./timeline-clip-diagnostics";
import { timelineProxyScene } from "./timeline-proxy-scene";
export { dataTreeKeyOfRows } from "./type-value-diagnostics";
import { storedTypeValueDiagnostics, TYPE_VALUE_DIAGNOSTIC_TYPES } from "./type-value-diagnostics";

export type ContentDiagnosticContext = {
  /** Class graphs, their lineage and the project's Enums and Structures: Class variable values and Timeline tracks. */
  classes: ClassVariableValueContext;
  /** The stored-value walk's context: Enum and Structure values wherever documents keep them. */
  values: RuntimeValueContext;
  /** Every Timeline Clip of the project, for clips that share a name within their Timeline Asset. */
  timelineClips: readonly ProjectTimelineClip[];
  /** An asset's display name by guid. */
  assetName: (guid: string) => string | undefined;
  /** A Timeline Asset's name by guid, when it is one. */
  timelineAssetName: (guid: string) => string | undefined;
  /** Whether a Class exists (a proxy's). */
  classExists: (classId: string) => boolean;
};

/**
 * The context Play and Export check with: the project's Class graphs (closed Classes by their headers, open ones as
 * their tabs hold them), its Timeline Clips and asset names, and `values`, the translation context the build reads
 * Enums, Structures and Class variables by, whose Enums and Structures also name and check every Class variable value.
 */
export function projectContentDiagnosticContext(input: {
  assets: ReadonlyArray<IndexedAsset>;
  openDocuments: ReadonlyArray<{ ref: { kind: string; path: string }; content: unknown }>;
  values: RuntimeValueContext;
}): ContentDiagnosticContext {
  const parentOf = classParentLookup(input.assets);
  const headers = new Map(input.assets.map((asset) => [asset.header.guid, asset.header]));
  // Messages name a project Class by its asset's name.
  const classNames = new Map(input.assets.flatMap((asset) => isClassAssetType(asset.header.type) ? [[classIdForGraphPath(asset.path), asset.header.name] as const] : []));
  return {
    classes: {
      classLabel: (classId) => classNames.get(classId),
      graphs: collectClassGraphsForPalette({ assets: input.assets, openDocuments: input.openDocuments as Parameters<typeof collectClassGraphsForPalette>[0]["openDocuments"], classIdForPath: classIdForGraphPath }),
      parentOf,
      schemas: input.values.schemas,
    },
    values: input.values,
    timelineClips: projectTimelineClips(input.assets, input.openDocuments),
    assetName: (guid) => headers.get(guid)?.name,
    timelineAssetName: (guid) => headers.get(guid)?.type === "Timeline" ? headers.get(guid)?.name : undefined,
    classExists: (classId) => parentOf(classId) !== null,
  };
}

/** A fingerprint of what the checks read beyond each document, for caches of their rows, which add `dataTreeKeyOfRows` per document. */
export function contentDiagnosticContextKey(context: ContentDiagnosticContext, timelineAssets: ReadonlyArray<readonly [string, string]>): string {
  return JSON.stringify([
    runtimeValueContextKey(context.values),
    Object.entries(context.classes.graphs).sort(([a], [b]) => a.localeCompare(b)).map(([id, graph]) => [id, context.classes.parentOf(id) ?? null,
      (graph.members ?? []).filter((member) => member.kind === "variable" && !member.functionId)
        .map((member) => [member.id, member.name, member.typeId, member.typeClassId ?? null, member.container ?? null, member.keyTypeId ?? null, member.keyTypeClassId ?? null]),
      (graph.components ?? []).map((component) => [component.id, component.classId, component.name ?? null])]),
    context.timelineClips.map((entry) => [entry.documentPath, entry.clip.timelineAsset ?? null, entry.clip.name]),
    timelineAssets,
  ]);
}

/** A document as the checks name and anchor it: its asset type, path, display name and document id. */
export type ContentDiagnosticDocument = { type: string; path: string; name: string; graphId: string; payload: unknown };

/** Document types `contentDiagnostics` checks. */
export const CONTENT_DIAGNOSTIC_TYPES: ReadonlySet<string> = TYPE_VALUE_DIAGNOSTIC_TYPES;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The content rows of one document; none for a type it does not check. */
export function contentDiagnostics(document: ContentDiagnosticDocument, context: ContentDiagnosticContext): Diagnostic[] {
  if (!CONTENT_DIAGNOSTIC_TYPES.has(document.type)) return [];
  const anchor = { assetGuid: document.path, graphId: document.graphId };
  const tracks = { graphs: context.classes.graphs, parentOf: context.classes.parentOf };
  const out: Diagnostic[] = [];
  if ((document.type === "Scene" || document.type === "SceneLayer") && isRecord(document.payload)) {
    const scene: Pick<SerializedScene, "actors" | "timelineClips"> = {
      actors: Array.isArray(document.payload.actors) ? document.payload.actors as SerializedActor[] : [],
      timelineClips: normalizeTimelineClips(document.payload.timelineClips) ?? [],
    };
    out.push(
      ...timelineClipDiagnostics(scene.timelineClips, anchor),
      ...timelineTrackDiagnostics(scene, tracks, anchor),
      ...timelineClipBindingDiagnostics(context.timelineClips, document.path, anchor, context.assetName),
      ...classVariableValueDiagnostics(scene.actors, context.classes, anchor),
    );
  } else if (document.type === "TimelineClip2D" || document.type === "TimelineClip3D") {
    const twoD = document.type === "TimelineClip2D";
    const payload = normalizeTimelineClipAsset(document.payload);
    out.push(
      ...timelineClipAssetDiagnostics(payload, { twoD, timelineAssetName: context.timelineAssetName, classExists: context.classExists }, anchor),
      // The proxies as the Timeline lists them: a component a proxy's Class lost, or a variable it dropped.
      ...timelineTrackDiagnostics(timelineProxyScene(payload, document.name, context.classes.graphs, twoD), tracks, anchor),
    );
  }
  out.push(...storedTypeValueDiagnostics([document], context.values));
  return out.map(asContentRow);
}

/** `row` marked as the content checks', so its document's graph validation leaves it alone. */
export function asContentRow(row: Diagnostic): Diagnostic {
  return { ...row, source: "content" };
}
