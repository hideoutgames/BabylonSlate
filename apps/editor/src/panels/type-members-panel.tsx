import { useRef, useState, type MouseEvent } from "react";
import type { IDockviewPanelProps } from "dockview-react";
import {
  NumberField,
  PanelFrame,
  TreeView,
  TypeColorMark,
  pinPickerColorVar,
  pinPickerLabel,
  useEditorReadOnly,
} from "@haptic/editor-kit";
import { Button } from "@haptic/ui/components/button";
import {
  ChevronDownIcon,
  ChevronUpIcon,
  CopyPlusIcon,
  PlusIcon,
  Trash2Icon,
} from "lucide-react";
import { ENUM_VALUE_MAX, enumMemberId, structFieldKey, type StructField } from "@haptic/scripting";
import { useDocumentActions, useOpenDocument, useRegistryState } from "../context/document-context";
import { useDocumentWorkspace } from "../context/document-workspace-context";
import { useDeleteTypeMember } from "./use-delete-type-member";
import { useTypeAssetEditing } from "../context/type-asset-editing-context";
import { IconActionButton } from "../components/icon-action-button";
import { usePhoneTouchSizing } from "../shell/use-platform-layout";
import { useDeleteWithReferenceCheck } from "../components/use-delete-with-reference-check";
import { useKeybindCommand, useKeybindings } from "../context/keybind-context";
import {
  addEnumMember,
  addStructureField,
  duplicateEnumMember,
  duplicateStructureField,
  enumMemberNameError,
  enumMemberReplacement,
  moveEnumMember,
  moveStructureField,
  patchEnumMember,
  patchStructureField,
  removeEnumMember,
  removeStructureField,
  structureFieldNameError,
} from "../lib/asset-settings";
import {
  asEnumAsset,
  asStructureAsset,
  memberKey,
  parseMemberIndex,
} from "../lib/type-asset-payload";

/** A TagContainer is stored as its built-in Structure but is a type of its own in every picker. */
const fieldPickerType = (field: StructField) =>
  field.typeId === "struct" && field.typeClassId === "engine:TagContainer" ? "tagContainer" : field.typeId;

export function TypeMembersPanel(_props: IDockviewPanelProps) {
  void _props;
  const { documentId } = useDocumentWorkspace();
  const readOnly = useEditorReadOnly();
  const { applyAssetDocumentChange } = useDocumentActions();
  const { selectedMemberId, setSelectedMemberId } = useTypeAssetEditing();
  const doc = useOpenDocument(documentId);
  const payload = (doc?.content ?? {}) as Record<string, unknown>;
  const kind = doc?.ref.kind;
  const selectedIndex = parseMemberIndex(selectedMemberId);
  // Double-tap, double-click or F2 on a member renames it in place.
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const phoneRows = usePhoneTouchSizing();

  const commit = (next: Record<string, unknown>) => {
    void applyAssetDocumentChange(documentId, next);
  };
  const { deleteMember, deleteError } = useDeleteTypeMember(documentId);
  const { assetRegistry } = useRegistryState();
  const deleteCheck = useDeleteWithReferenceCheck();
  const owner = doc ? { path: doc.ref.path, content: doc.content } : null;
  /** The asset's guid as graphs name it: the indexed one, else the payload's. */
  const typeGuid = (fallback: string) =>
    (doc ? assetRegistry?.getByPath?.(doc.ref.path)?.header.guid : undefined) ?? fallback;
  // Rows are selected by index, so a moved row takes the selection to its new
  // slot. The click must not reach the row, which would select the old slot.
  const moveRow = (
    event: MouseEvent,
    next: Record<string, unknown>,
    index: number,
  ) => {
    event.stopPropagation();
    commit(next);
    setSelectedMemberId(memberKey(index));
  };

  // Duplicate puts a copy of the selected row right after it and selects the copy.
  const keybinds = useKeybindings();
  const panelRef = useRef<HTMLDivElement>(null);
  const duplicateSelected = () => {
    if (selectedIndex === null) return;
    if (kind === "enum") {
      const asset = asEnumAsset(payload);
      if (!asset.members[selectedIndex]) return;
      commit(duplicateEnumMember(asset, selectedIndex));
    } else if (kind === "structure") {
      const asset = asStructureAsset(payload);
      if (!asset.fields[selectedIndex]) return;
      commit(duplicateStructureField(asset, selectedIndex));
    } else return;
    setSelectedMemberId(memberKey(selectedIndex + 1));
  };
  useKeybindCommand("edit.duplicate", duplicateSelected, {
    focusWithinRef: panelRef,
    edits: true,
    enabled: () => selectedIndex !== null && renamingId === null,
  });
  /** The trash button and Delete: what uses the selected row is asked about first. */
  const removeEnumRow = () => {
    const asset = asEnumAsset(payload);
    const member = selectedIndex === null ? undefined : asset.members[selectedIndex];
    if (selectedIndex === null || !member) return;
    const enumGuid = typeGuid(asset.guid);
    // Values that held the member take the first member left; with none left they stay as they are.
    const replacement = enumMemberReplacement(asset, selectedIndex) ?? undefined;
    const memberId = enumMemberId(member);
    const remove = (content: unknown) => {
      commit(removeEnumMember(asEnumAsset(content as Record<string, unknown>), memberId));
      setSelectedMemberId(null);
    };
    deleteCheck.requestDelete({
      owner,
      targets: [{ kind: "enumMember", enumGuid, memberId }],
      label: member.name,
      enumReplacement: replacement,
      enumReplacementName: asset.members.find((entry) => enumMemberId(entry) === replacement)?.name,
      perform: remove,
      performWithReferences: replacement === undefined ? undefined : () =>
        deleteMember(enumGuid, member.name, { kind: "removeEnumMember", memberId, replacement }, () => setSelectedMemberId(null)),
    });
  };
  const removeStructureRow = () => {
    const asset = asStructureAsset(payload);
    const field = selectedIndex === null ? undefined : asset.fields[selectedIndex];
    if (selectedIndex === null || !field) return;
    const structGuid = typeGuid(asset.guid);
    const fieldId = structFieldKey(field);
    const remove = (content: unknown) => {
      commit(removeStructureField(asStructureAsset(content as Record<string, unknown>), fieldId));
      setSelectedMemberId(null);
    };
    // Stored values are keyed by field id: with references, every value of the Structure loses the field.
    deleteCheck.requestDelete({
      owner,
      targets: [{ kind: "structField", structGuid, fieldId }],
      label: field.name,
      perform: remove,
      performWithReferences: () =>
        deleteMember(structGuid, field.name, { kind: "removeStructField", fieldId }, () => setSelectedMemberId(null)),
    });
  };
  const removeSelected = kind === "enum" ? removeEnumRow : removeStructureRow;
  useKeybindCommand("edit.delete", removeSelected, {
    focusWithinRef: panelRef,
    edits: true,
    enabled: () => (kind === "enum" || kind === "structure") && selectedIndex !== null && renamingId === null,
  });
  const deleteChord = keybinds.get("edit.delete")?.[0];
  const duplicateButton = (label: string, testId: string) => {
    const chord = keybinds.get("edit.duplicate")?.[0];
    return (
      <IconActionButton
        edits
        label={label}
        {...(chord ? { shortcut: chord } : {})}
        disabled={selectedIndex === null}
        onClick={duplicateSelected}
        data-testid={testId}
      >
        <CopyPlusIcon />
      </IconActionButton>
    );
  };

  if (kind === "enum") {
    const asset = asEnumAsset(payload);
    return (
      <PanelFrame
        data-testid="enum-members-panel"
        toolbar={
          <>
            <IconActionButton
              edits
              label="Add Member"
              onClick={() => {
                const next = addEnumMember(asset);
                commit(next);
                setSelectedMemberId(memberKey(next.members.length - 1));
              }}
              data-testid="enum-add-member"
            >
              <PlusIcon />
            </IconActionButton>
            {duplicateButton("Duplicate Member", "enum-duplicate-member")}
            <IconActionButton
              edits
              label="Remove Member"
              {...(deleteChord ? { shortcut: deleteChord } : {})}
              disabled={selectedIndex === null}
              onClick={removeSelected}
              data-testid="enum-remove-member"
            >
              <Trash2Icon />
            </IconActionButton>
          </>
        }
      >
        <div ref={panelRef} className="h-full min-h-0">
          <TreeView
            touchRows={phoneRows}
            nodes={asset.members.map((member, index) => ({
              id: memberKey(index),
              label: member.name,
              depth: 0,
              hasChildren: false,
              expanded: false,
              renamable: true,
              draggable: false,
              trailing: (
                <>
                  <NumberField
                    integer
                    min={0}
                    max={ENUM_VALUE_MAX}
                    className="h-6 min-h-6 w-16 text-xs"
                    value={member.value}
                    disabled={readOnly}
                    aria-label={`${member.name} value`}
                    onChange={(value) => commit(patchEnumMember(asset, index, { value }))}
                  />
                  <MoveButtons
                    name={member.name}
                    first={index === 0}
                    last={index === asset.members.length - 1}
                    onUp={(event) => moveRow(event, moveEnumMember(asset, index, -1), index - 1)}
                    onDown={(event) => moveRow(event, moveEnumMember(asset, index, 1), index + 1)}
                  />
                </>
              ),
            }))}
            selectedId={selectedIndex === null ? null : memberKey(selectedIndex)}
            onSelect={(id) => setSelectedMemberId(id)}
            renamingId={renamingId}
            onRenameRequest={setRenamingId}
            validateRename={(id, name) => {
              const index = parseMemberIndex(id);
              return index === null ? null : enumMemberNameError(asset, index, name);
            }}
            onRenameDone={(id, name) => {
              setRenamingId(null);
              const index = parseMemberIndex(id);
              const before = index === null ? undefined : asset.members[index];
              // A refused name never reaches here. Stored values hold the member's id, so nothing else changes.
              if (name === null || index === null || !before || enumMemberNameError(asset, index, name)) return;
              if (name !== before.name) commit(patchEnumMember(asset, index, { name }));
            }}
            emptyLabel="No Members"
            aria-label="Enum Members"
            data-testid="enum-members-tree"
          />
        </div>
        {deleteError ? <p role="alert" className="px-2 py-1 text-xs text-destructive" data-testid="enum-delete-error">{deleteError}</p> : null}
        {deleteCheck.dialog}
      </PanelFrame>
    );
  }

  if (kind === "structure") {
    const asset = asStructureAsset(payload);
    return (
      <PanelFrame
        data-testid="structure-members-panel"
        toolbar={
          <>
            <IconActionButton
              edits
              label="Add Field"
              onClick={() => {
                const next = addStructureField(asset);
                commit(next);
                setSelectedMemberId(memberKey(next.fields.length - 1));
              }}
              data-testid="structure-add-field"
            >
              <PlusIcon />
            </IconActionButton>
            {duplicateButton("Duplicate Field", "structure-duplicate-field")}
            <IconActionButton
              edits
              label="Remove Field"
              {...(deleteChord ? { shortcut: deleteChord } : {})}
              disabled={selectedIndex === null}
              onClick={removeSelected}
              data-testid="structure-remove-field"
            >
              <Trash2Icon />
            </IconActionButton>
          </>
        }
      >
        <div ref={panelRef} className="h-full min-h-0">
          <TreeView
            touchRows={phoneRows}
            nodes={asset.fields.map((field, index) => ({
              id: memberKey(index),
              label: field.name,
              depth: 0,
              hasChildren: false,
              expanded: false,
              renamable: true,
              draggable: false,
              icon: <TypeColorMark colorVar={pinPickerColorVar(fieldPickerType(field))} />,
              preview: (
                <span className="text-xs text-muted-foreground">{pinPickerLabel(fieldPickerType(field))}</span>
              ),
              trailing: (
                <MoveButtons
                  name={field.name}
                  first={index === 0}
                  last={index === asset.fields.length - 1}
                  onUp={(event) => moveRow(event, moveStructureField(asset, index, -1), index - 1)}
                  onDown={(event) => moveRow(event, moveStructureField(asset, index, 1), index + 1)}
                />
              ),
            }))}
            selectedId={selectedIndex === null ? null : memberKey(selectedIndex)}
            onSelect={(id) => setSelectedMemberId(id)}
            renamingId={renamingId}
            onRenameRequest={setRenamingId}
            validateRename={(id, name) => {
              const index = parseMemberIndex(id);
              return index === null ? null : structureFieldNameError(asset, index, name);
            }}
            onRenameDone={(id, name) => {
              setRenamingId(null);
              const index = parseMemberIndex(id);
              if (name !== null && index !== null && !structureFieldNameError(asset, index, name)) commit(patchStructureField(asset, index, { name }));
            }}
            emptyLabel="No Fields"
            aria-label="Structure Fields"
            data-testid="structure-fields-tree"
          />
        </div>
        {deleteError ? <p role="alert" className="px-2 py-1 text-xs text-destructive" data-testid="structure-delete-error">{deleteError}</p> : null}
        {deleteCheck.dialog}
      </PanelFrame>
    );
  }

  return (
    <PanelFrame data-testid="type-members-panel">
      <p className="p-3 text-sm text-muted-foreground">No members</p>
    </PanelFrame>
  );
}

/** Reorder controls at the end of a member row. */
function MoveButtons({
  name,
  first,
  last,
  onUp,
  onDown,
}: {
  name: string;
  first: boolean;
  last: boolean;
  onUp: (event: MouseEvent) => void;
  onDown: (event: MouseEvent) => void;
}) {
  const readOnly = useEditorReadOnly();
  return (
    <>
      <Button type="button" variant="ghost" size="icon-xs" aria-label={`Move ${name} up`} disabled={readOnly || first} onClick={onUp}>
        <ChevronUpIcon />
      </Button>
      <Button type="button" variant="ghost" size="icon-xs" aria-label={`Move ${name} down`} disabled={readOnly || last} onClick={onDown}>
        <ChevronDownIcon />
      </Button>
    </>
  );
}
