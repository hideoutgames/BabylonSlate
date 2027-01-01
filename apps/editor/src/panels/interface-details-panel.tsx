import { useEffect, useMemo, useState } from "react";
import { memberNameError } from "@haptic/assets";
import type { IDockviewPanelProps } from "dockview-react";
import {
  CLASS_PIN_PICKER_TYPES,
  PanelFrame,
  PinListEditor,
  PropertyGrid,
  type PinListRow,
} from "@haptic/editor-kit";
import {
  useDocumentActions,
  useRegistryState,
  useOpenDocument,
} from "../context/document-context";
import { useOpenDocumentsOfKinds } from "../lib/use-open-documents-of-kinds";
import { useDocumentWorkspace } from "../context/document-workspace-context";
import { useTypeAssetEditing } from "../context/type-asset-editing-context";
import { patchScriptInterfaceMethod, scriptInterfaceMethodNameError } from "../lib/asset-settings";
import { classAssetLabels } from "../lib/class-asset-lookup";
import { subclassClassEntries } from "../lib/component-property-rows";
import {
  collectGraphTypeAssets,
  typeAssetPickerEntries,
} from "../lib/logic-graph-document";
import { delegateSignatureEntries } from "../lib/delegate-signatures";
import { useClassGraphs } from "../lib/use-class-graphs";
import {
  asScriptInterfaceAsset,
  parseMemberIndex,
  pinKey,
} from "../lib/type-asset-payload";

/** Open Structure, Enum and Data Definition tabs override their saved types. */
const TYPE_KINDS = ["structure", "enum", "data-definition"] as const;

export function InterfaceDetailsPanel(_props: IDockviewPanelProps) {
  void _props;
  const { documentId } = useDocumentWorkspace();
  const { applyAssetDocumentChange } = useDocumentActions();
  const { assetRegistry, registryEpoch } = useRegistryState();
  const typeDocuments = useOpenDocumentsOfKinds(TYPE_KINDS);
  const classGraphs = useClassGraphs();
  const { selectedMemberId, selectedPinId, setSelectedPinId } =
    useTypeAssetEditing();
  const doc = useOpenDocument(documentId);
  const asset = asScriptInterfaceAsset(
    (doc?.content ?? {}) as Record<string, unknown>,
  );
  const selectedIndex = parseMemberIndex(selectedMemberId);
  const method =
    selectedIndex !== null ? asset.methods[selectedIndex] : undefined;

  const commit = (next: Record<string, unknown>) => {
    void applyAssetDocumentChange(documentId, next);
  };

  const rows: PinListRow[] = useMemo(() => {
    if (!method || selectedIndex === null) return [];
    return method.pins.map((pin, pinIndex) => ({
      id: pinKey(selectedIndex, pinIndex),
      name: pin.name,
      type: pin.typeId,
      direction: pin.direction,
      ...(pin.typeClassId ? { typeClassId: pin.typeClassId } : {}),
      ...(pin.typeId === "delegate" ? { signature: (pin.signature ?? []) as PinListRow["signature"] } : {}),
    }));
  }, [method, selectedIndex]);
  /** Why the Name typed for the selected method was refused; it belongs to that method only. */
  const [nameError, setNameError] = useState<string | null>(null);
  useEffect(() => setNameError(null), [selectedIndex]);
  // Event Dispatchers of every Class, for a Delegate pin's Signature.
  const delegateSignatures = useMemo(() => {
    void registryEpoch;
    return delegateSignatureEntries(classGraphs, undefined, classAssetLabels(assetRegistry?.list() ?? []));
  }, [assetRegistry, classGraphs, registryEpoch]);

  if (!method || selectedIndex === null) {
    return (
      <PanelFrame data-testid="interface-details-panel">
        <p className="p-3 text-sm text-muted-foreground">
          Select a method to edit pins.
        </p>
      </PanelFrame>
    );
  }

  return (
    <PanelFrame data-testid="interface-details-panel">
      <div className="flex flex-col gap-3 p-2">
        <PropertyGrid
          rows={[
            {
              id: "method-name",
              kind: "text",
              label: "Name",
              value: method.name,
              // Implementations and calls name the method by id; its name must stay free, and applies when the edit ends.
              onChange: () => setNameError(null),
              onCommit: (value) => {
                const refused = scriptInterfaceMethodNameError(asset, selectedIndex, value);
                setNameError(refused);
                if (!refused && value.trim() !== method.name) {
                  commit(patchScriptInterfaceMethod(asset, selectedIndex, { name: value.trim() }));
                }
              },
              ...(nameError ? { error: nameError } : {}),
            },
            {
              id: "method-require-implementation",
              kind: "boolean",
              label: "Require Implementation",
              description: "Off: a Class may leave this function out (a warning), and calling it returns each output's default.",
              value: method.requireImplementation !== false,
              onChange: (value: boolean) => {
                const next = { ...method };
                if (value) delete next.requireImplementation;
                else next.requireImplementation = false;
                commit({ ...asset, methods: asset.methods.map((entry, index) => (index === selectedIndex ? next : entry)) });
              },
            },
          ]}
        />
        <PinListEditor
          title="Pins"
          rows={rows}
          selectedId={selectedPinId}
          onSelect={setSelectedPinId}
          showDirection
          // A pin's name is its argument key; its id is its pin id on implementations and Call nodes.
          validateName={(name, others) => memberNameError(name, others.map((row) => row.name), { noun: "pin" })}
          showOptional={false}
          showDefault={false}
          types={CLASS_PIN_PICKER_TYPES}
          delegateSignatures={delegateSignatures}
          classEntries={subclassClassEntries(
            "Object",
            assetRegistry?.list() ?? [],
          )}
          typeAssets={typeAssetPickerEntries(
            collectGraphTypeAssets({
              assets: assetRegistry?.list() ?? [],
              openDocuments: typeDocuments,
            }),
          )}
          onChange={(nextRows) => {
            // A row of a saved pin keeps that pin's id (a pin saved without one, its name); a new row's id is its own.
            const saved = new Map(rows.map((row, index) => [row.id, method.pins[index]]));
            const pins = nextRows.map((row) => ({
              id: saved.has(row.id) ? (saved.get(row.id)?.id ?? saved.get(row.id)?.name ?? row.id) : row.id,
              name: row.name,
              typeId: String(row.type),
              direction: row.direction === "out" ? ("out" as const) : ("in" as const),
              ...(row.typeClassId?.trim()
                ? { typeClassId: row.typeClassId.trim() }
                : {}),
              ...(row.type === "delegate" ? { signature: [...(row.signature ?? [])] } : {}),
            }));
            commit(
              patchScriptInterfaceMethod(asset, selectedIndex, { pins }),
            );
          }}
        />
      </div>
    </PanelFrame>
  );
}
