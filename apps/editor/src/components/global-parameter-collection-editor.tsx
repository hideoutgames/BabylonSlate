import { useState } from "react";
import type { IDockviewPanelProps } from "dockview-react";
import { memberNameError } from "@haptic/assets";
import {
  GLOBAL_PARAMETER_NAME_MAX,
  GLOBAL_PARAMETER_TYPES,
  GLOBAL_PARAMETER_TYPE_LABELS,
  globalParameterStartValue,
  normalizeGlobalParameterCollection,
  resizeGlobalParameterValue,
  uniqueGlobalParameterName,
  type GlobalParameter,
  type GlobalParameterType,
} from "@haptic/core";
import { EntryListEditor, PanelFrame, PropertyGrid, type PropertyRow } from "@haptic/editor-kit";
import { useDocumentActions, useOpenDocument } from "../context/document-context";
import { useDocumentWorkspace } from "../context/document-workspace-context";
import { newParticleParameterId, particleParameterValueRow } from "../lib/particle-parameter-rows";

/** One row's cells, and their headings: side by side with room, else Name and Type above a full-width Default. */
const PARAMETER_COLUMNS =
  "grid min-w-0 grid-cols-2 items-start gap-x-2 *:last:col-span-2 @xl:grid-cols-[minmax(0,15rem)_9rem_minmax(0,1fr)] @xl:*:last:col-span-1";

/**
 * A Global Parameter Collection's parameters as a table: add, rename, retype, reorder and delete them and
 * edit their defaults. Script nodes find a parameter by its exact name, so an empty, too long or
 * taken name is refused with its reason under the field; retyping resizes the
 * default, and a new Color starts opaque. Every Material, Particle Graph and Class graph that reads a parameter follows it.
 */
export function GlobalParameterListEditor({
  parameters,
  onChange,
}: {
  parameters: readonly GlobalParameter[];
  /** `mergeKey` groups one gesture's edits into one undo entry. */
  onChange: (next: GlobalParameter[], mergeKey?: string) => void;
}) {
  /** Why the name last typed for a parameter (by id) was refused. */
  const [nameErrors, setNameErrors] = useState<Record<string, string>>({});
  const setNameError = (id: string, error: string | null) => setNameErrors((current) => {
    if ((current[id] ?? null) === error) return current;
    const next = { ...current };
    if (error) next[id] = error;
    else delete next[id];
    return next;
  });
  const rows = (parameter: GlobalParameter, update: (value: GlobalParameter, mergeKey?: string) => void): PropertyRow[] => [
    {
      id: `global-parameter-${parameter.id}-name`,
      kind: "text",
      label: "Name",
      value: parameter.name,
      onChange: () => setNameError(parameter.id, null),
      onCommit: (text) => {
        const name = text.trim();
        const refused = name.length > GLOBAL_PARAMETER_NAME_MAX
          ? `Use ${GLOBAL_PARAMETER_NAME_MAX} characters or fewer.`
          : memberNameError(name, parameters.filter((entry) => entry.id !== parameter.id).map((entry) => entry.name), { noun: "parameter" });
        setNameError(parameter.id, refused);
        if (!refused && name !== parameter.name) update({ ...parameter, name });
      },
      ...(nameErrors[parameter.id] ? { error: nameErrors[parameter.id] } : {}),
    },
    {
      id: `global-parameter-${parameter.id}-type`,
      kind: "enum",
      label: "Type",
      value: parameter.type,
      options: GLOBAL_PARAMETER_TYPES.map((type) => ({ value: type, label: GLOBAL_PARAMETER_TYPE_LABELS[type] })),
      onChange: (next) => {
        const type = next as GlobalParameterType;
        const defaultValue = resizeGlobalParameterValue(parameter.defaultValue, type);
        // A value that becomes a Color starts opaque.
        if (type === "color" && parameter.type !== "color") defaultValue[3] = 1;
        update({ ...parameter, type, defaultValue });
      },
    },
    particleParameterValueRow({
      id: `global-parameter-${parameter.id}-default`,
      label: "Default",
      type: parameter.type,
      value: parameter.defaultValue,
      onChange: (defaultValue) => update({ ...parameter, defaultValue }, `global-parameter:${parameter.id}:default`),
    }),
  ];
  return (
    <EntryListEditor<GlobalParameter>
      items={parameters}
      getItemKey={(parameter) => parameter.id}
      onChange={(next) => onChange(next)}
      onCreate={(): GlobalParameter => ({
        id: newParticleParameterId(),
        name: uniqueGlobalParameterName(parameters),
        type: "float",
        defaultValue: globalParameterStartValue("float"),
      })}
      addLabel="Add Parameter"
      countNoun={{ one: "parameter", other: "parameters" }}
      touchAdaptive
      // Each field keeps its own name for assistive tech, so the headings are only for the eye.
      columnHeadings={(
        <div aria-hidden="true" className="hidden pt-1 text-xs text-muted-foreground @xl:block">
          <div className={PARAMETER_COLUMNS}>
            <span>Name</span>
            <span>Type</span>
            <span>Default</span>
          </div>
        </div>
      )}
      renderItem={({ item }) => (
        <div className={PARAMETER_COLUMNS}>
          {rows(item, (value, mergeKey) =>
            onChange(parameters.map((entry) => (entry.id === value.id ? value : entry)), mergeKey),
          ).map((row) => <PropertyGrid key={row.id} density="compact" hideLabels rows={[row]} />)}
        </div>
      )}
      data-testid="global-parameter-list"
    />
  );
}

/** Global Parameter Collection **Parameters** window. */
export function GlobalParameterCollectionPanel(_props: IDockviewPanelProps) {
  void _props;
  const { documentId } = useDocumentWorkspace();
  const { applyAssetDocumentChange } = useDocumentActions();
  const doc = useOpenDocument(documentId);
  const collection = normalizeGlobalParameterCollection(doc?.content);
  return (
    <PanelFrame data-testid="global-parameter-collection-panel">
      <div className="@container max-w-4xl px-2 pb-2">
        <GlobalParameterListEditor
          parameters={collection.parameters}
          onChange={(parameters, mergeKey) => {
            void applyAssetDocumentChange(
              documentId,
              normalizeGlobalParameterCollection({ ...collection, parameters }) as unknown as Record<string, unknown>,
              mergeKey,
            );
          }}
        />
      </div>
    </PanelFrame>
  );
}
