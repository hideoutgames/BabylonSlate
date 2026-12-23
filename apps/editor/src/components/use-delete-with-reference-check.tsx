import { stripAssetFileSuffix } from "@haptic/assets";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useDocumentActions, useRegistryState } from "../context/document-context";
import { classParentLookup } from "../lib/class-asset-lookup";
import type { MemberReferenceTarget } from "../lib/member-references";
import { scanMemberReferences, type MemberReferenceScanResult } from "../services/member-reference-scan";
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
  /**
   * An Enum member's delete: what the values holding it are set to (the member id
   * stored) and that member's name, which the dialog says it is, with how many
   * Map entries keep the deleted member as their key.
   */
  enumReplacement?: string;
  enumReplacementName?: string;
  /**
   * The delete itself, called once: right away when nothing references the targets, else on **Delete** unless
   * `performWithReferences` is set. `content` is the owner's content now, with the edits made while the scan ran:
   * delete from it, by id, never from what the request was made with.
   */
  perform: (content: unknown) => void;
  /** The delete on **Delete**, when references were found or could not be checked. */
  performWithReferences?: (content: unknown) => void;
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
    const { owner } = request;
    if (!owner || request.targets.length === 0) {
      request.perform(owner?.content);
      return;
    }
    const currentContent = () =>
      getOpenDocuments().find((doc) => doc.ref.path === owner.path)?.content ?? owner.content;
    // An unknown answer is treated as "may be referenced": only a full scan that found nothing deletes at once.
    const decide = (result: MemberReferenceScanResult | null) => {
      if (result && result.total === 0 && result.unchecked === 0) {
        request.perform(currentContent());
        return;
      }
      const perform = request.performWithReferences ?? request.perform;
      setConfirm({
        label: request.label,
        plural: request.plural,
        removesOwnReferences: request.removesOwnReferences,
        resetsValuesTo: request.enumReplacement === undefined ? undefined : request.enumReplacementName ?? request.enumReplacement,
        result,
        perform: () => perform(currentContent()),
      });
    };
    const controller = new AbortController();
    let scanned: ReturnType<typeof scanMemberReferences>;
    try {
      const assets = assetRegistry?.list?.() ?? [];
      scanned = scanMemberReferences({
        owner: {
          ...owner,
          name: owner.name ??
            assetRegistry?.getByPath?.(owner.path)?.header.name ??
            (stripAssetFileSuffix(owner.path.split("/").at(-1) ?? "") || owner.path),
        },
        targets: request.targets,
        registry: assetRegistry,
        openDocuments: getOpenDocuments(),
        parentOf: classParentLookup(assets),
        deletedFunctionIds: request.deletedFunctionIds,
        includeAllScripts: request.includeAllScripts,
        enumReplacement: request.enumReplacement,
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
