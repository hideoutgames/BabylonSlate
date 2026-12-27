import { useMemo, useSyncExternalStore } from "react";
import type { IDockviewPanelProps } from "dockview-react";
import { documentId, labelFromPath, normalizeTimelineAsset } from "@haptic/core";
import { TIMELINE_CLIP_BUILT_IN_DISPATCHERS } from "@haptic/object-model";
import { PanelFrame, PropertyGrid, TreeView, TypeVisualIcon, pinPickerLabel, resolveTypeVisual, type PropertyRow, type TreeViewNode, TablerMovieIcon } from "@haptic/editor-kit";
import { usePhoneTouchSizing } from "../shell/use-platform-layout";
import { Button } from "@haptic/ui/components/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@haptic/ui/components/empty";
import { FieldDescription } from "@haptic/ui/components/field";
import { LayersIcon, MapIcon, ZapIcon } from "lucide-react";
import { useDocumentActions, useOpenDocument, useRegistryState } from "../context/document-context";
import { useDocumentWorkspace } from "../context/document-workspace-context";
import { isSceneClipDocument, projectTimelineClips, timelineAssetClips, type ProjectTimelineClip } from "../lib/timeline-asset-index";
import { requestTimelineClipFocus } from "../lib/timeline-clip-focus";
import { useOpenDocumentsOfKinds } from "../lib/use-open-documents-of-kinds";

const CLIP_DOCUMENT_KINDS = ["scene", "scene-layer", "timeline-clip-2d", "timeline-clip-3d"] as const;

/** The clip each Timeline Asset document shows in Events, by document id. */
const selectedClips = new Map<string, string>();
const selectionListeners = new Set<() => void>();
function selectClip(document: string, key: string): void {
  selectedClips.set(document, key);
  for (const listener of selectionListeners) listener();
}
function useSelectedClip(document: string): string | undefined {
  return useSyncExternalStore(
    (listener) => {
      selectionListeners.add(listener);
      return () => selectionListeners.delete(listener);
    },
    () => selectedClips.get(document),
    () => undefined,
  );
}
const clipKey = (entry: ProjectTimelineClip) => `${entry.documentPath}\u0000${entry.clip.id}`;

/** The open Timeline Asset, its description commit and the clips bound to it, saved or open. */
function useTimelineAsset() {
  const { documentId: id } = useDocumentWorkspace();
  const { applyAssetDocumentChange } = useDocumentActions();
  const doc = useOpenDocument(id);
  const { assetRegistry, registryEpoch } = useRegistryState();
  const sceneDocuments = useOpenDocumentsOfKinds(CLIP_DOCUMENT_KINDS);
  const asset = normalizeTimelineAsset(doc?.content);
  const guid = doc ? assetRegistry?.getByPath(doc.ref.path)?.header.guid : undefined;
  const clips = useMemo(() => {
    void registryEpoch;
    return guid ? timelineAssetClips(projectTimelineClips(assetRegistry?.list() ?? [], sceneDocuments), guid) : [];
  }, [assetRegistry, guid, registryEpoch, sceneDocuments]);
  const commitDescription = (description: string) => {
    if (description !== asset.description) {
      void applyAssetDocumentChange(id, { ...asset, description }, "timeline-asset:description");
    }
  };
  return { id, asset, clips, commitDescription };
}

/** Timeline Clips window: the Description, and the clips bound to this asset with where each lives. */
export function TimelineAssetClipsPanel(_props: IDockviewPanelProps) {
  void _props;
  const { id, asset, clips, commitDescription } = useTimelineAsset();
  const { openDocument, setActiveDocument, setSceneMode, getOpenDocuments } = useDocumentActions();
  const touch = usePhoneTouchSizing();
  const selected = useSelectedClip(id) ?? (clips[0] ? clipKey(clips[0]) : undefined);
  const open = async (entry: ProjectTimelineClip) => {
    const target = documentId({ kind: entry.documentKind, path: entry.documentPath });
    // A scene clip opens its Scene or Scene Layer in Timeline mode on that clip; a clip asset opens itself.
    const scene = isSceneClipDocument(entry.documentKind);
    if (scene) requestTimelineClipFocus(target, entry.clip.id);
    if (getOpenDocuments().some((doc) => doc.id === target)) setActiveDocument(target);
    else await openDocument({ kind: entry.documentKind, path: entry.documentPath, label: labelFromPath(entry.documentPath) });
    if (scene) setSceneMode(target, "timeline");
  };
  const rows: PropertyRow[] = [{
    id: "timeline-asset-description", kind: "text", label: "Description", value: asset.description,
    onChange: () => {}, onCommit: commitDescription,
  }];
  const nodes: TreeViewNode[] = clips.map((entry) => ({
    id: clipKey(entry),
    label: entry.clip.name,
    depth: 0,
    hasChildren: false,
    expanded: false,
    renamable: false,
    draggable: false,
    icon: <TablerMovieIcon className="size-3.5 text-muted-foreground" />,
    trailing: <span className="flex items-center gap-2 text-xs text-muted-foreground">
      {entry.documentKind === "scene" ? <MapIcon className="size-3.5" aria-hidden />
        : entry.documentKind === "scene-layer" ? <LayersIcon className="size-3.5" aria-hidden />
          : <TypeVisualIcon visual={resolveTypeVisual({ assetType: entry.documentKind === "timeline-clip-2d" ? "TimelineClip2D" : "TimelineClip3D" })} />}
      <span className="max-w-32 truncate">{entry.documentName}</span>
      <span className="tabular-nums">{entry.clip.length.toFixed(2)} s</span>
      <Button size={touch ? "sm" : "xs"} variant="ghost" onClick={(event) => { event.stopPropagation(); void open(entry); }}
        data-testid={`timeline-asset-open-${entry.clip.id}`}>Open</Button>
    </span>,
  }));
  return <PanelFrame data-testid="timeline-asset-clips-panel">
    <div className="flex min-h-0 flex-1 flex-col gap-2 p-2">
      <PropertyGrid rows={rows} />
      <FieldDescription className="px-2 text-xs">
        Clips bound to this asset. Bind a Scene's or Scene Layer's clip from its Clips window; this list is read from those documents.
      </FieldDescription>
      <div className="min-h-0 flex-1">
        {clips.length ? <TreeView
          aria-label="Timeline Clips"
          data-testid="timeline-asset-clips"
          rowHeight={touch ? 44 : undefined}
          nodes={nodes}
          selectedId={selected ?? null}
          onSelect={(key) => selectClip(id, key)}
        /> : <Empty className="h-full gap-3 p-4" data-testid="timeline-asset-empty">
          <EmptyHeader>
            <EmptyMedia variant="icon"><TablerMovieIcon /></EmptyMedia>
            <EmptyTitle>No Clips</EmptyTitle>
            <EmptyDescription>In a Scene's Timeline mode, right-click a clip in Clips and choose Bind to Timeline Asset.</EmptyDescription>
          </EmptyHeader>
        </Empty>}
      </div>
    </div>
  </PanelFrame>;
}

/** Events window: the Event Dispatchers of the selected clip, its Custom Event Tracks and the built-in ones. */
export function TimelineAssetEventsPanel(_props: IDockviewPanelProps) {
  void _props;
  const { id, clips } = useTimelineAsset();
  const key = useSelectedClip(id);
  const clip = clips.find((entry) => clipKey(entry) === key) ?? clips[0];
  // What the clip declares, to read: the clip's Custom Event Tracks are edited in its Scene or Scene Layer.
  const events = clip ? [
    ...clip.clip.events.map((event) => ({
      name: event.name,
      detail: event.inputs.length ? event.inputs.map((input) => `${input.name}: ${pinPickerLabel(input.typeId)}`).join(", ") : "No Inputs",
    })),
    ...TIMELINE_CLIP_BUILT_IN_DISPATCHERS.map((name) => ({ name, detail: "Built In" })),
  ] : [];
  return <PanelFrame data-testid="timeline-asset-events-panel">
    {clip ? <div className="flex flex-col gap-2 p-2">
      <div className="flex items-center gap-1.5 px-2 text-sm font-medium [&_svg]:size-4"><ZapIcon />{clip.clip.name}</div>
      <ul className="flex flex-col" aria-label={`${clip.clip.name} Events`} data-testid="timeline-asset-events">
        {events.map((event) => (
          <li key={event.name} className="flex h-7 min-w-0 items-center gap-2 px-2 text-sm" data-testid={`timeline-asset-event-${event.name}`}>
            <span className="min-w-0 truncate" title={event.name}>{event.name}</span>
            <span className="ml-auto min-w-0 shrink-[2] truncate text-xs text-muted-foreground" title={event.detail}>{event.detail}</span>
          </li>
        ))}
      </ul>
      <FieldDescription className="px-2 text-xs">Event Dispatchers of the selected clip, from its Custom Event Tracks. {clip.documentKind === "scene" ? "Edit them in the clip's Scene." : clip.documentKind === "scene-layer" ? "Edit them in the clip's Scene Layer." : "Edit them in the Timeline Clip asset."}</FieldDescription>
    </div> : <Empty className="h-full gap-3 p-4">
      <EmptyHeader>
        <EmptyMedia variant="icon"><ZapIcon /></EmptyMedia>
        <EmptyTitle>No Clip Selected</EmptyTitle>
        <EmptyDescription>Select a clip in Timeline Clips to see its events.</EmptyDescription>
      </EmptyHeader>
    </Empty>}
  </PanelFrame>;
}
