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
 * targets and, unless every candidate was read and none references them, asks
 * first in a `DeleteReferencesDialog` (a scan that fails asks in its could-not-check state).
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
    // An unknown answer is treated as "may be referenced": only a full scan that found nothing deletes at once.
    const decide = (result: MemberReferenceResult | null) => {
      if (result && result.total === 0 && result.unchecked === 0) {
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
    let scanned: ReturnType<typeof scanMemberReferences>;
    try {
      const assets = assetRegistry?.list?.() ?? [];
      scanned = scanMemberReferences({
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
    } catch {
      decide(null);
      return;
    }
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
        decide(null);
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
