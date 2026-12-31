import { useRef } from "react";
import type { IDockviewPanelProps } from "dockview-react";
import { PanelFrame } from "@haptic/editor-kit";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@haptic/ui/components/empty";
import { CopyPlusIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { useDocumentActions, useOpenDocument, useRegistryState } from "../context/document-context";
import { useDocumentWorkspace } from "../context/document-workspace-context";
import { useTypeAssetEditing } from "../context/type-asset-editing-context";
import { IconActionButton } from "../components/icon-action-button";
import { useDeleteWithReferenceCheck } from "../components/use-delete-with-reference-check";
import { useKeybindCommand, useKeybindings } from "../context/keybind-context";
import {
  addScriptInterfaceMethod,
  duplicateScriptInterfaceMethod,
  removeScriptInterfaceMethod,
} from "../lib/asset-settings";
import {
  asScriptInterfaceAsset,
  memberKey,
  parseMemberIndex,
} from "../lib/type-asset-payload";

export function InterfaceMethodsPanel(_props: IDockviewPanelProps) {
  void _props;
  const { documentId } = useDocumentWorkspace();
  const { applyAssetDocumentChange } = useDocumentActions();
  const { selectedMemberId, setSelectedMemberId } = useTypeAssetEditing();
  const doc = useOpenDocument(documentId);
  const asset = asScriptInterfaceAsset(
    (doc?.content ?? {}) as Record<string, unknown>,
  );
  const selectedIndex = parseMemberIndex(selectedMemberId);

  const commit = (next: Record<string, unknown>) => {
    void applyAssetDocumentChange(documentId, next);
  };
  const { assetRegistry } = useRegistryState();
  const deleteCheck = useDeleteWithReferenceCheck();
  const keybinds = useKeybindings();
  const duplicateChord = keybinds.get("edit.duplicate")?.[0];
  const listRef = useRef<HTMLDivElement>(null);
  /** A copy of the selected method right after it, then selected. */
  const duplicateSelected = () => {
    if (selectedIndex === null || !asset.methods[selectedIndex]) return;
    commit(duplicateScriptInterfaceMethod(asset, selectedIndex));
    setSelectedMemberId(memberKey(selectedIndex + 1));
  };
  useKeybindCommand("edit.duplicate", duplicateSelected, {
    focusWithinRef: listRef,
    edits: true,
    enabled: () => selectedIndex !== null,
  });
  /** The trash button and Delete: what calls or implements the selected method is asked about first. */
  const removeSelected = () => {
    const method = selectedIndex === null ? undefined : asset.methods[selectedIndex];
    if (selectedIndex === null || !method || !doc) return;
    const interfaceGuid = assetRegistry?.getByPath?.(doc.ref.path)?.header.guid ?? asset.guid;
    deleteCheck.requestDelete({
      owner: { path: doc.ref.path, content: doc.content },
      targets: [{ kind: "interfaceMethod", interfaceGuid, methodId: method.id }],
      label: method.name,
      perform: (content) => {
        commit(removeScriptInterfaceMethod(asScriptInterfaceAsset(content as Record<string, unknown>), method.id));
        setSelectedMemberId(null);
      },
    });
  };
  useKeybindCommand("edit.delete", removeSelected, {
    focusWithinRef: listRef,
    edits: true,
    enabled: () => selectedIndex !== null,
  });
  const deleteChord = keybinds.get("edit.delete")?.[0];

  return (
    <PanelFrame
      data-testid="interface-methods-panel"
      toolbar={
        <>
          <IconActionButton
            edits
            label="Add Method"
            onClick={() => {
              const next = addScriptInterfaceMethod(asset);
              commit(next);
              setSelectedMemberId(memberKey(next.methods.length - 1));
            }}
            data-testid="interface-add-method"
          >
            <PlusIcon />
          </IconActionButton>
          <IconActionButton
            edits
            label="Duplicate Method"
            {...(duplicateChord ? { shortcut: duplicateChord } : {})}
            disabled={selectedIndex === null}
            onClick={duplicateSelected}
            data-testid="interface-duplicate-method"
          >
            <CopyPlusIcon />
          </IconActionButton>
          <IconActionButton
            edits
            label="Remove Method"
            {...(deleteChord ? { shortcut: deleteChord } : {})}
            disabled={selectedIndex === null}
            onClick={removeSelected}
            data-testid="interface-remove-method"
          >
            <Trash2Icon />
          </IconActionButton>
        </>
      }
    >
      {asset.methods.length === 0 ? (
        <Empty data-testid="interface-methods-empty">
          <EmptyHeader>
            <EmptyTitle>No Methods</EmptyTitle>
            <EmptyDescription>
              Add a method to author its signature.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <div ref={listRef} className="flex flex-col">
          {asset.methods.map((method, index) => {
            const selected = selectedIndex === index;
            return (
              <button
                key={`${method.name}-${index}`}
                type="button"
                className={`flex min-h-[var(--chrome-row,28px)] items-center px-2 text-left text-sm ${
                  selected ? "bg-accent font-medium" : "hover:bg-accent/50"
                }`}
                data-testid={`interface-method-${index}`}
                onClick={() => setSelectedMemberId(memberKey(index))}
              >
                {method.name}
              </button>
            );
          })}
        </div>
      )}
      {deleteCheck.dialog}
    </PanelFrame>
  );
}
