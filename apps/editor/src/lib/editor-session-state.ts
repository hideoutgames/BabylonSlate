import type { SerializedActor, SerializedTimelineClip } from "@haptic/core";
import { createGraphClipboard, type GraphClipboard } from "@haptic/graph-ui";
import type { EditorCameraSessionState } from "@haptic/render";
import type { ClassMemberClipboard } from "./class-member-clipboard";
import type { CopiedComponent } from "./component-clipboard";
import type { CopiedTimelineKeys, CopiedTimelineTrack } from "./timeline-track-edits";
import { moveKeyedEntry } from "./move-keyed-entry";
import type { ParticleModuleId } from "./particle-value-modes";
import type { PlaceActorsView } from "./place-actors";
import type { CopiedAttachment } from "./scene-actor-clipboard";
import { DEFAULT_SCENE_ASSET_KINDS, type SceneAssetKind } from "./scene-assets";

export type GraphSessionViewport = { x: number; y: number; zoom: number };

/**
 * Graphs of one kind paste each other's nodes: every Class graph with its functions and the scripts of Scenes and Scene
 * Layers, Materials with Material Functions, Particle Graphs, one Extension's graph type, transition rules, and the
 * state graphs of 2D or of 3D Animation Graphs.
 */
export type GraphClipboardKind = "script" | "material" | "particle" | `extension:${string}` | "anim-rule" | "anim-pose-2d" | "anim-pose-3d";

const NO_PREVIEW_ENTRIES: ReadonlyMap<string, number> = new Map();

/**
 * A Scene Layer tab's Preview Size: the screen its viewport lays the layer out for. `canvas` is the design canvas
 * itself (nothing moves); the presets are aspect ratios at the canvas's size; `custom` is `custom` pixels.
 */
export type SceneLayerPreviewPreset = "canvas" | "16:9" | "16:10" | "4:3" | "21:9" | "3:2" | "9:16" | "custom";
export interface SceneLayerPreviewSize {
  preset: SceneLayerPreviewPreset;
  /** The Custom size in pixels, kept while another preset is picked. */
  custom: { width: number; height: number };
}
export const DEFAULT_SCENE_LAYER_PREVIEW_SIZE: SceneLayerPreviewSize = { preset: "canvas", custom: { width: 1280, height: 720 } };

/** Assets panel view choices, shared by every Scene and Scene Layer tab of the session. */
export type AssetsPanelPreferences = {
  view: "cards" | "list";
  sort: "name" | "type" | "folder";
  showPluginContent: boolean;
  /** Asset Types the panel lists; each host reads the kinds it offers. */
  shownKinds: readonly SceneAssetKind[];
};

/**
 * Editor state for one project session, keyed by document id: editor
 * camera poses, graph pan/zoom per surface and particle module cards the
 * user closed, plus the clipboards of the Outliner (actors), the Inspector's
 * component cards (one component's data, shared by Scene, Scene Layer, Class and
 * Prefab Inspectors), the Class tree (members), the Clips window (Timeline Clips), the Timeline window (keys
 * and tracks) and the graph canvases (nodes, by kind of graph), which outlive the document they were copied from, and the
 * Place Actors view (search, category, filters, sort and scroll) for Scenes
 * and for Scene Layers, and the Assets panel's view choices. Nothing here is
 * persisted: it lives in memory only.
 * It is deliberately non-reactive: callers read it when they
 * mount or render and write it without notifying anyone, so saving a camera
 * pose or a pan never re-renders the editor. The one exception is each
 * Switcher's Preview Entry, which the viewport draws (`subscribePreviewEntries`). Closing a tab keeps its entries
 * (reopening a Scene restores its view); a new project session starts empty.
 */
export class EditorSessionState {
  private actorClipboard: { overlay: boolean; actors: SerializedActor[]; documentId: string; attachments: CopiedAttachment[] } | null = null;
  private componentClipboard: CopiedComponent | null = null;
  private classMemberClipboard: ClassMemberClipboard | null = null;
  private timelineClipClipboard: SerializedTimelineClip[] | null = null;
  private timelineKeyClipboard: CopiedTimelineKeys | null = null;
  private timelineTrackClipboard: CopiedTimelineTrack | null = null;
  private assetsPanel: AssetsPanelPreferences = {
    view: "cards",
    sort: "name",
    showPluginContent: true,
    shownKinds: DEFAULT_SCENE_ASSET_KINDS,
  };

  readAssetsPanelPreferences(): AssetsPanelPreferences {
    return { ...this.assetsPanel };
  }

  writeAssetsPanelPreferences(next: Partial<AssetsPanelPreferences>): void {
    this.assetsPanel = { ...this.assetsPanel, ...next };
  }

  /** `attachments` hold the parents outside the copy, which only `documentId` has. */
  copyActors(actors: SerializedActor[], overlay: boolean, documentId = "", attachments: CopiedAttachment[] = []): void {
    this.actorClipboard = structuredClone({ actors, overlay, documentId, attachments });
  }

  hasCopiedActors(overlay: boolean): boolean {
    return this.actorClipboard?.overlay === overlay && this.actorClipboard.actors.length > 0;
  }

  readCopiedActors(overlay: boolean): SerializedActor[] {
    return this.actorClipboard?.overlay === overlay
      ? structuredClone(this.actorClipboard.actors)
      : [];
  }

  /** What the copied actors were attached to outside the copy, for a paste into the document they came from. */
  readCopiedAttachments(documentId: string): CopiedAttachment[] {
    return this.actorClipboard?.documentId === documentId ? structuredClone(this.actorClipboard.attachments) : [];
  }

  copyComponent(component: CopiedComponent): void {
    this.componentClipboard = structuredClone(component);
  }

  /** Whether the copied component is one of `classId`, the only class it pastes onto. */
  hasCopiedComponent(classId: string): boolean {
    return this.componentClipboard?.classId === classId;
  }

  readCopiedComponent(): CopiedComponent | null {
    return this.componentClipboard ? structuredClone(this.componentClipboard) : null;
  }

  copyTimelineClips(clips: readonly SerializedTimelineClip[]): void {
    this.timelineClipClipboard = structuredClone([...clips]);
  }

  hasCopiedTimelineClips(): boolean {
    return (this.timelineClipClipboard?.length ?? 0) > 0;
  }

  readCopiedTimelineClips(): SerializedTimelineClip[] {
    return this.timelineClipClipboard ? structuredClone(this.timelineClipClipboard) : [];
  }

  copyTimelineKeys(keys: CopiedTimelineKeys): void {
    this.timelineKeyClipboard = structuredClone(keys);
  }

  readCopiedTimelineKeys(): CopiedTimelineKeys | null {
    return this.timelineKeyClipboard ? structuredClone(this.timelineKeyClipboard) : null;
  }

  copyTimelineTrack(track: CopiedTimelineTrack): void {
    this.timelineTrackClipboard = structuredClone(track);
  }

  readCopiedTimelineTrack(): CopiedTimelineTrack | null {
    return this.timelineTrackClipboard ? structuredClone(this.timelineTrackClipboard) : null;
  }

  copyClassMembers(members: ClassMemberClipboard): void {
    this.classMemberClipboard = structuredClone(members);
  }

  hasCopiedClassMembers(): boolean {
    const copied = this.classMemberClipboard;
    return Boolean(copied && copied.variables.length + copied.functions.length + copied.events.length > 0);
  }

  readCopiedClassMembers(): ClassMemberClipboard | null {
    return this.classMemberClipboard ? structuredClone(this.classMemberClipboard) : null;
  }

  private readonly graphClipboards = new Map<GraphClipboardKind, GraphClipboard>();

  graphClipboard(kind: GraphClipboardKind): GraphClipboard {
    let clipboard = this.graphClipboards.get(kind);
    if (!clipboard) this.graphClipboards.set(kind, (clipboard = createGraphClipboard()));
    return clipboard;
  }

  /** Keyed by host kind: Scene Layers list other categories than Scenes. */
  private readonly placeActorsViews = new Map<"scene" | "overlay", PlaceActorsView>();

  loadPlaceActorsView(overlay: boolean): PlaceActorsView | null {
    return this.placeActorsViews.get(overlay ? "overlay" : "scene") ?? null;
  }

  savePlaceActorsView(overlay: boolean, view: PlaceActorsView): void {
    this.placeActorsViews.set(overlay ? "overlay" : "scene", view);
  }

  private readonly cameraPoses = new Map<string, EditorCameraSessionState>();
  private readonly graphViewports = new Map<string, Map<string, GraphSessionViewport>>();
  private readonly closedModules = new Map<string, ReadonlySet<ParticleModuleId>>();
  /**
   * Renamed id → current id. A workspace mounted under the old id unmounts
   * after the rename and saves its camera on the way out; that write lands on
   * the new id instead of resurrecting state under the old one.
   */
  private readonly forwards = new Map<string, string>();

  private writeId(documentId: string): string {
    return this.forwards.get(documentId) ?? documentId;
  }

  loadCameraPose(documentId: string): EditorCameraSessionState | null {
    return this.cameraPoses.get(documentId) ?? null;
  }

  saveCameraPose(
    documentId: string,
    pose: EditorCameraSessionState | null | undefined,
  ): void {
    const id = this.writeId(documentId);
    if (pose) this.cameraPoses.set(id, pose);
    else this.cameraPoses.delete(id);
  }

  loadGraphViewport(
    documentId: string,
    surface: string,
  ): GraphSessionViewport | null {
    return this.graphViewports.get(documentId)?.get(surface) ?? null;
  }

  saveGraphViewport(
    documentId: string,
    surface: string,
    viewport: GraphSessionViewport,
  ): void {
    const id = this.writeId(documentId);
    let surfaces = this.graphViewports.get(id);
    if (!surfaces) {
      surfaces = new Map();
      this.graphViewports.set(id, surfaces);
    }
    surfaces.set(surface, viewport);
  }

  /**
   * The entry each Scene Layer Actor Switcher of a document previews instead of its Initial Index, by Switcher id
   * (a Scene Layer's actor, or a Switcher Class's Prefab Root). Editor-only view state: never saved, never dirtying.
   * Unlike the rest of this store it is reactive (`subscribePreviewEntries`), since the viewport draws it.
   */
  private readonly previewEntries = new Map<string, ReadonlyMap<string, number>>();
  private readonly previewEntryListeners = new Set<() => void>();

  loadPreviewEntries(documentId: string): ReadonlyMap<string, number> {
    return this.previewEntries.get(documentId) ?? NO_PREVIEW_ENTRIES;
  }

  /** Preview `index` for the Switcher, or, with undefined, the entry Play starts with. */
  savePreviewEntry(documentId: string, switcherId: string, index: number | undefined): void {
    const id = this.writeId(documentId);
    const current = this.previewEntries.get(id) ?? NO_PREVIEW_ENTRIES;
    if (current.get(switcherId) === index) return;
    const next = new Map(current);
    if (index === undefined) next.delete(switcherId);
    else next.set(switcherId, index);
    if (next.size === 0) this.previewEntries.delete(id);
    else this.previewEntries.set(id, next);
    for (const listener of this.previewEntryListeners) listener();
  }

  subscribePreviewEntries(listener: () => void): () => void {
    this.previewEntryListeners.add(listener);
    return () => this.previewEntryListeners.delete(listener);
  }

  /**
   * Each Scene Layer tab's Preview Size (`SceneLayerPreviewSize`), by document. Editor-only view state: never saved,
   * never dirtying; reactive (`subscribeLayerPreviewSizes`), since the viewport draws it.
   */
  private readonly layerPreviewSizes = new Map<string, SceneLayerPreviewSize>();
  private readonly layerPreviewSizeListeners = new Set<() => void>();

  loadLayerPreviewSize(documentId: string): SceneLayerPreviewSize {
    return this.layerPreviewSizes.get(documentId) ?? DEFAULT_SCENE_LAYER_PREVIEW_SIZE;
  }

  saveLayerPreviewSize(documentId: string, size: SceneLayerPreviewSize): void {
    const id = this.writeId(documentId);
    const current = this.layerPreviewSizes.get(id) ?? DEFAULT_SCENE_LAYER_PREVIEW_SIZE;
    if (current.preset === size.preset && current.custom.width === size.custom.width && current.custom.height === size.custom.height) return;
    this.layerPreviewSizes.set(id, { preset: size.preset, custom: { ...size.custom } });
    for (const listener of this.layerPreviewSizeListeners) listener();
  }

  subscribeLayerPreviewSizes(listener: () => void): () => void {
    this.layerPreviewSizeListeners.add(listener);
    return () => this.layerPreviewSizeListeners.delete(listener);
  }

  loadClosedModules(documentId: string): ReadonlySet<ParticleModuleId> | null {
    return this.closedModules.get(documentId) ?? null;
  }

  saveClosedModules(
    documentId: string,
    closed: ReadonlySet<ParticleModuleId>,
  ): void {
    this.closedModules.set(this.writeId(documentId), closed);
  }

  /**
   * A renamed or moved document keeps its view state under the new id.
   * Anything already under `newId` described another asset and is dropped.
   * Late writes under `oldId` forward to `newId` until a document opens at
   * `oldId` again.
   */
  rekeyDocument(oldId: string, newId: string): void {
    if (oldId === newId) return;
    if (this.actorClipboard?.documentId === oldId) this.actorClipboard.documentId = newId;
    moveKeyedEntry(this.cameraPoses, oldId, newId);
    moveKeyedEntry(this.graphViewports, oldId, newId);
    moveKeyedEntry(this.closedModules, oldId, newId);
    if (this.layerPreviewSizes.has(oldId) || this.layerPreviewSizes.has(newId)) {
      moveKeyedEntry(this.layerPreviewSizes, oldId, newId);
      for (const listener of this.layerPreviewSizeListeners) listener();
    }
    if (this.previewEntries.has(oldId) || this.previewEntries.has(newId)) {
      moveKeyedEntry(this.previewEntries, oldId, newId);
      for (const listener of this.previewEntryListeners) listener();
    }
    this.forwards.delete(newId);
    for (const [from, to] of this.forwards) {
      if (to === oldId) this.forwards.set(from, newId);
    }
    this.forwards.set(oldId, newId);
  }

  /** A document opened at `id` owns that id again: stop forwarding its writes. */
  documentOpened(id: string): void {
    this.forwards.delete(id);
  }
}
