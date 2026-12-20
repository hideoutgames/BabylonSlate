/**
 * The content checks of a Scene, Scene Layer or Timeline Clip asset and of the raw documents the game reads: one
 * producer per document for Compiler Results (the open document, `compiler-results-panel.tsx`) and for Play (every
 * document Play prepares, `play-content-service.ts` `checkPlayContent`), so the two report the same rows with the same
 * severity. A Scene's or Scene Layer's rows: its Timeline Clips' Custom Event Track names, the clips' names within
 * their Timeline Asset, tracks that cannot animate, placed actors', components' and Actor Switcher entries' Class
 * variable values, and the Enum and Structure values its Timeline keys and event tracks hold. A Timeline Clip asset's:
 * its Timeline Asset, proxies and tracks, and its stored values. Every other raw document: its stored values.
 */
import { normalizeTimelineClipAsset, normalizeTimelineClips, type SerializedActor, type SerializedScene } from "@haptic/core";
import type { Diagnostic } from "@haptic/scripting";
import { classVariableValueDiagnostics, type ClassVariableValueContext } from "./class-variable-value-diagnostics";
import type { RuntimeValueContext } from "./runtime-document-values";
import type { ProjectTimelineClip } from "./timeline-asset-index";
import { timelineClipAssetDiagnostics, timelineClipBindingDiagnostics, timelineClipDiagnostics, timelineTrackDiagnostics } from "./timeline-clip-diagnostics";
import { timelineProxyScene } from "./timeline-proxy-scene";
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
  return out;
}
