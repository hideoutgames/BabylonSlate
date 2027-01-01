import { useMemo } from "react";
import type { IDockviewPanelProps } from "dockview-react";
import { normalizeGlobalEventPayload, type GlobalEventPayload } from "@haptic/core";
import {
  CLASS_PIN_PICKER_TYPES,
  PanelFrame,
  PinListEditor,
  PropertyGrid,
} from "@haptic/editor-kit";
import { GraphEditor } from "@haptic/graph-ui";
import {
  useDocumentActions,
  useOpenDocument,
  useRegistryState,
} from "../context/document-context";
import { useDocumentWorkspace } from "../context/document-workspace-context";
import { classAssetLabels } from "../lib/class-asset-lookup";
import { subclassClassEntries } from "../lib/component-property-rows";
import { delegateSignatureEntries } from "../lib/delegate-signatures";
import { useDeleteWithReferenceCheck } from "../components/use-delete-with-reference-check";
import { globalEventFieldRow, globalEventFieldsFromRows, globalEventPreviewGraph, removedGlobalEventFields } from "../lib/global-event-editing";
import { useGraphSessionViewport } from "../lib/graph-session-viewport";
import {
  collectGraphTypeAssets,
  typeAssetPickerEntries,
} from "../lib/logic-graph-document";
import { useClassGraphs } from "../lib/use-class-graphs";
import { useOpenDocumentsOfKinds } from "../lib/use-open-documents-of-kinds";

/** Open Structure, Enum and Data Definition tabs override their saved types. */
const TYPE_KINDS = ["structure", "enum", "data-definition"] as const;

/** The open Global Event's guid, name and payload, read from its tab. */
function useGlobalEventDocument() {
  const { documentId } = useDocumentWorkspace();
  const doc = useOpenDocument(documentId);
  const { assetRegistry, registryEpoch } = useRegistryState();
  const asset = useMemo(() => {
    void registryEpoch;
    return doc ? assetRegistry?.getByPath(doc.ref.path) : undefined;
  }, [assetRegistry, doc, registryEpoch]);
  const payload = useMemo(
    () => normalizeGlobalEventPayload(doc?.content, asset?.header.name ?? doc?.ref.label ?? "Global Event"),
    [asset?.header.name, doc?.content, doc?.ref.label],
  );
  return { documentId, guid: asset?.header.guid ?? "", payload };
}

/** The Graph window: the event node as every graph that receives it shows it. Pan and zoom only. */
export function GlobalEventGraphPanel(_props: IDockviewPanelProps) {
  void _props;
  const { documentId, guid, payload } = useGlobalEventDocument();
  const { sessionViewport, onSessionViewportChange } = useGraphSessionViewport(documentId, "global-event");
  const graph = useMemo(() => globalEventPreviewGraph(guid, payload), [guid, payload]);
  // The canvas reads its graph once, so a changed event mounts a new one.
  const signature = useMemo(() => JSON.stringify(payload), [payload]);
  return (
    <PanelFrame data-testid="global-event-graph-panel">
      <GraphEditor
        key={signature}
        readOnly
        initialGraph={graph}
        sessionViewport={sessionViewport}
        onSessionViewportChange={onSessionViewportChange}
      />
    </PanelFrame>
  );
}

/** The Inspector window: the event's Name and its Fields. Every edit is one document change (Undo, Save All). */
export function GlobalEventDetailsPanel(_props: IDockviewPanelProps) {
  void _props;
  const { documentId, guid, payload } = useGlobalEventDocument();
  const { applyAssetDocumentChange } = useDocumentActions();
  const { assetRegistry, registryEpoch } = useRegistryState();
  const typeDocuments = useOpenDocumentsOfKinds(TYPE_KINDS);
  const classGraphs = useClassGraphs();
  const rows = payload.fields.map(globalEventFieldRow);
  const deleteCheck = useDeleteWithReferenceCheck();
  const doc = useOpenDocument(documentId);
  const delegateSignatures = useMemo(() => {
    void registryEpoch;
    return delegateSignatureEntries(classGraphs, undefined, classAssetLabels(assetRegistry?.list() ?? []));
  }, [assetRegistry, classGraphs, registryEpoch]);
  const commit = (next: GlobalEventPayload) => {
    void applyAssetDocumentChange(documentId, next as unknown as Record<string, unknown>);
  };
  return (
    <PanelFrame data-testid="global-event-details-panel">
      <div className="flex flex-col gap-3 p-2">
        <PropertyGrid
          rows={[{
            id: "global-event-name",
            kind: "text",
            label: "Name",
            value: payload.name,
            onChange: (value) => {
              const name = value.trim();
              if (!name || name === payload.name) return;
              commit({ ...payload, name });
            },
          }]}
        />
        <PinListEditor
          title="Fields"
          rows={rows}
          itemLabel="Field"
          testIdPrefix="global-event-field"
          data-testid="global-event-fields"
          showContainer
          showOptional={false}
          showDefault={false}
          types={CLASS_PIN_PICKER_TYPES}
          delegateSignatures={delegateSignatures}
          classEntries={subclassClassEntries("Object", assetRegistry?.list() ?? [])}
          typeAssets={typeAssetPickerEntries(collectGraphTypeAssets({
            assets: assetRegistry?.list() ?? [],
            openDocuments: typeDocuments,
          }))}
          onChange={(nextRows) => {
            const fields = globalEventFieldsFromRows(nextRows);
            const removed = removedGlobalEventFields(payload.fields, fields);
            // Removing a field graphs use asks first, as removing a Structure field does.
            deleteCheck.requestDelete({
              owner: doc && removed.length > 0 ? { path: doc.ref.path, content: doc.content } : null,
              targets: removed.map((field) => ({ kind: "globalEventField" as const, globalEventGuid: guid, fieldId: field.id })),
              label: removed.length === 1 ? removed[0]!.name : `${removed.length} Fields`,
              plural: removed.length > 1,
              perform: (content) => {
                if (removed.length === 0) return commit({ ...payload, fields });
                const current = normalizeGlobalEventPayload(content, payload.name);
                commit({ ...current, fields: current.fields.filter((field) => !removed.some((gone) => gone.id === field.id)) });
              },
            });
          }}
        />
      </div>
      {deleteCheck.dialog}
    </PanelFrame>
  );
}
