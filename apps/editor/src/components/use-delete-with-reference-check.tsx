import { stripAssetFileSuffix } from "@haptic/assets";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useDocumentActions, useRegistryState } from "../context/document-context";
import { classParentLookup } from "../lib/class-asset-lookup";
import type { MemberReferenceResult, MemberReferenceTarget } from "../lib/member-references";
import { scanMemberReferences } from "../services/member-reference-scan";
import { DeleteReferencesDialog, type DeleteReferencesRequest } from "./delete-references-dialog";

export type DeleteWithReferenceCheck = {
  /** The owning document: its path, current (unsaved) content and Self class; the name defaults to the indexed asset's. */
  owner: { path: string; name?: string; content: unknown; selfClassId?: string } | null;
  targets: readonly MemberReferenceTarget[];
  /** The title's name: a member's name, or `3 Members`. */
  label: string;
  plural?: boolean;
  removesOwnReferences?: boolean;
  deletedFunctionIds?: ReadonlySet<string>;
  includeAllScripts?: boolean;
  /** The delete itself, called once: right away when nothing references the targets, else on **Delete**. */
  perform: () => void;
};

/**
 * Deletes through a reference check: scans the project for references to the
 * targets and, only when there are some, asks first in a `DeleteReferencesDialog`.
 * A request made while a scan runs is ignored; one whose panel unmounts is dropped.
 * Render `dialog` once in the calling panel.
 */
export function useDeleteWithReferenceCheck(): {
  requestDelete: (request: DeleteWithReferenceCheck) => void;
  dialog: ReactNode;
  pending: boolean;
} {
  const { assetRegistry } = useRegistryState();
  const { getOpenDocuments } = useDocumentActions();
  const [pending, setPending] = useState(false);
  const [confirm, setConfirm] = useState<(DeleteReferencesRequest & { perform: () => void }) | null>(null);
  const scan = useRef<AbortController | null>(null);
  useEffect(() => () => scan.current?.abort(), []);

  const requestDelete = useCallback((request: DeleteWithReferenceCheck) => {
    if (scan.current) return;
    if (!request.owner || request.targets.length === 0) {
      request.perform();
      return;
    }
    const decide = (result: MemberReferenceResult) => {
      if (result.total === 0) {
        request.perform();
        return;
      }
      setConfirm({
        label: request.label,
        plural: request.plural,
        removesOwnReferences: request.removesOwnReferences,
        result,
        perform: request.perform,
      });
    };
    const controller = new AbortController();
    const assets = assetRegistry?.list?.() ?? [];
    const scanned = scanMemberReferences({
      owner: {
        ...request.owner,
        name: request.owner.name ??
          assetRegistry?.getByPath?.(request.owner.path)?.header.name ??
          (stripAssetFileSuffix(request.owner.path.split("/").at(-1) ?? "") || request.owner.path),
      },
      targets: request.targets,
      registry: assetRegistry,
      openDocuments: getOpenDocuments(),
      parentOf: classParentLookup(assets),
      deletedFunctionIds: request.deletedFunctionIds,
      includeAllScripts: request.includeAllScripts,
      signal: controller.signal,
    });
    if (!(scanned instanceof Promise)) {
      decide(scanned);
      return;
    }
    scan.current = controller;
    setPending(true);
    const settle = () => {
      scan.current = null;
      setPending(false);
    };
    scanned.then(
      (result) => {
        if (controller.signal.aborted) return;
        settle();
        decide(result);
      },
      () => {
        if (controller.signal.aborted) return;
        settle();
        // A scan that fails outright does not block the delete, which stays undoable.
        request.perform();
      },
    );
  }, [assetRegistry, getOpenDocuments]);

  const dialog = useMemo(() => (
    <DeleteReferencesDialog
      request={confirm}
      onCancel={() => setConfirm(null)}
      onConfirm={() => {
        const perform = confirm?.perform;
        setConfirm(null);
        perform?.();
      }}
    />
  ), [confirm]);

  return { requestDelete, dialog, pending };
}
