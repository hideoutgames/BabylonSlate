import { useMemo, useState } from "react";
import type { IDockviewPanelProps } from "dockview-react";
import { PanelFrame, TreeView, TypeVisualIcon, resolveTypeVisual, useAssetOpen, useListRowHeight } from "@haptic/editor-kit";
import { normalizeAudioChannelPayload, normalizeAudioMixerPayload } from "@haptic/assets";
import { useOpenDocument, useProjectState, useRegistryState } from "../context/document-context";
import { useDocumentWorkspace } from "../context/document-workspace-context";
import { asRecord } from "../lib/as-record";
import { audioRoutingRows } from "../lib/audio-routing-tree";
import { useOpenDocumentsOfKinds } from "../lib/use-open-documents-of-kinds";
import type { AudioRegistryEntry } from "../lib/use-sound-attenuation";

const AUDIO_MIXER_KINDS = ["audio-mixer"] as const;
const ROUTED_KINDS = ["audio-channel", "audio"] as const;

/**
 * Audio Channel **Routing** window: the channels it sits among, each with its volume on the project's Audio Mixer and
 * its effects, and the sounds that play through each. Open tabs' unsaved edits show.
 */
export function AudioChannelRoutingPanel(_props: IDockviewPanelProps) {
  void _props;
  const { documentId } = useDocumentWorkspace();
  const { assetRegistry, registryEpoch } = useRegistryState();
  const mixerGuid = useProjectState().projectDocument?.settings.audio?.audioMixerGuid ?? null;
  const mixerDrafts = useOpenDocumentsOfKinds(AUDIO_MIXER_KINDS);
  const routedDrafts = useOpenDocumentsOfKinds(ROUTED_KINDS);
  const doc = useOpenDocument(documentId);
  const openAsset = useAssetOpen();
  const rowHeight = useListRowHeight();
  const [selected, setSelected] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const content = doc?.content;
  const guid = doc?.ref.path ? assetRegistry?.getByPath?.(doc.ref.path)?.header.guid : undefined;
  const rows = useMemo(() => {
    void registryEpoch; // Registry headers mutate without replacing the registry.
    if (!guid) return [];
    const entries = (assetRegistry?.list() ?? []) as readonly AudioRegistryEntry[];
    const mixer = mixerGuid ? entries.find((entry) => entry.header.guid === mixerGuid && entry.header.type === "AudioMixer") : undefined;
    return audioRoutingRows(
      entries,
      { guid, payload: normalizeAudioChannelPayload(asRecord(content)) },
      mixer ? normalizeAudioMixerPayload(asRecord(mixerDrafts.find((draft) => draft.ref.path === mixer.path)?.content ?? mixer.header.payload)) : null,
      new Map(routedDrafts.map((draft) => [draft.ref.path, draft.content])),
    );
  }, [assetRegistry, content, guid, mixerDrafts, mixerGuid, registryEpoch, routedDrafts]);
  /** Rows under a collapsed channel stay out until it opens. */
  const visible = useMemo(() => {
    let hiddenBelow = Number.POSITIVE_INFINITY;
    return rows.filter((row) => {
      if (row.depth > hiddenBelow) return false;
      hiddenBelow = row.hasChildren && collapsed.has(row.guid) ? row.depth : Number.POSITIVE_INFINITY;
      return true;
    });
  }, [collapsed, rows]);
  return (
    <PanelFrame data-testid="audio-channel-routing-panel">
      <TreeView
        rowHeight={rowHeight}
        nodes={visible.map((row) => ({
          id: row.guid,
          label: row.name,
          depth: row.depth,
          hasChildren: row.hasChildren,
          expanded: !collapsed.has(row.guid),
          draggable: false,
          icon: <TypeVisualIcon visual={resolveTypeVisual({ assetType: row.type })} />,
          ...(row.detail ? { preview: <span className="block truncate text-xs text-muted-foreground">{row.detail}</span> } : {}),
        }))}
        selectedId={selected ?? guid ?? null}
        onSelect={setSelected}
        onActivate={(id) => {
          if (id !== guid && openAsset?.canOpen(id)) openAsset.openAsset(id);
        }}
        onToggleExpanded={(id) => setCollapsed((current) => {
          const next = new Set(current);
          if (!next.delete(id)) next.add(id);
          return next;
        })}
        emptyLabel="No Routing"
        aria-label="Audio Routing"
        data-testid="audio-routing-tree"
      />
    </PanelFrame>
  );
}
