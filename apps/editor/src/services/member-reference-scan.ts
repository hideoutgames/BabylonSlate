/**
 * Finds the assets that may reference a member and counts the references in
 * them (`member-references.ts`). Candidates are the asset itself, every open
 * document (in its unsaved state), the assets the registry lists as
 * referencing it, and, for a Class, its subclasses and the assets that
 * reference those. Closed candidates are read from storage; one that cannot
 * be read is counted as unchecked instead of failing the delete.
 */
import type { AssetRegistry, IndexedAsset } from "@haptic/assets";
import { walkAncestry } from "@haptic/editor-kit";
import { classIdFromClassAsset } from "../lib/class-asset-lookup";
import {
  countMemberReferences,
  isDocumentLocalTarget,
  referenceTargetClassId,
  type MemberReferenceDocument,
  type MemberReferenceResult,
  type MemberReferenceTarget,
} from "../lib/member-references";

/** The registry reads the scan uses; a registry without the reference index scans open documents only. */
export type MemberReferenceRegistry = Partial<Pick<AssetRegistry, "list" | "getByGuid" | "getByPath" | "showReferences" | "readAssetDocument">>;

export type MemberReferenceScanInput = {
  owner: {
    /** The owning document's path; its guid comes from the registry when indexed. */
    path: string;
    name: string;
    content: unknown;
    /** The class Self means in the owning document (a Class's id, a Scene script's host). */
    selfClassId?: string;
  };
  targets: readonly MemberReferenceTarget[];
  registry: MemberReferenceRegistry | null;
  openDocuments: ReadonlyArray<{ ref: { path: string; label?: string }; content: unknown }>;
  parentOf?: (classId: string) => string | null | undefined;
  deletedFunctionIds?: ReadonlySet<string>;
  /**
   * Also read every Class, Scene and Scene Layer: for references bound to a
   * project-wide setting rather than to the asset (Save Game fields).
   */
  includeAllScripts?: boolean;
  signal?: AbortSignal;
};

const SCRIPT_ASSET_TYPES = new Set(["Class", "Scene", "SceneLayer"]);

function selfClassIdOf(asset: IndexedAsset | undefined): string | undefined {
  return asset?.header.type === "Class" ? classIdFromClassAsset(asset) : undefined;
}

/**
 * The references to `input.targets`. Answers synchronously when every
 * candidate is already in memory (the owner and open documents), so a delete
 * with nothing to read from storage needs no wait.
 */
export function scanMemberReferences(
  input: MemberReferenceScanInput,
): MemberReferenceResult | Promise<MemberReferenceResult> {
  const { owner, targets, registry, signal } = input;
  const ownerAsset = registry?.getByPath?.(owner.path);
  const ownerGuid = ownerAsset?.header.guid ?? owner.path;
  const options = { parentOf: input.parentOf, deletedFunctionIds: input.deletedFunctionIds };
  const documents: MemberReferenceDocument[] = [{
    assetGuid: ownerGuid,
    assetName: owner.name,
    isThisAsset: true,
    selfClassId: owner.selfClassId ?? selfClassIdOf(ownerAsset),
    content: owner.content,
  }];
  if (targets.every(isDocumentLocalTarget)) return countMemberReferences(targets, documents, options);

  // Open documents are scanned as they are now, saved or not.
  const openByPath = new Map(input.openDocuments.map((doc) => [doc.ref.path, doc]));
  const seen = new Set<string>([owner.path]);
  for (const doc of input.openDocuments) {
    if (seen.has(doc.ref.path) || doc.content === null || doc.content === undefined) continue;
    seen.add(doc.ref.path);
    const asset = registry?.getByPath?.(doc.ref.path);
    documents.push({
      assetGuid: asset?.header.guid ?? doc.ref.path,
      assetName: asset?.header.name ?? doc.ref.label ?? doc.ref.path,
      isThisAsset: false,
      selfClassId: selfClassIdOf(asset),
      content: doc.content,
    });
  }

  const toRead: IndexedAsset[] = [];
  if (registry?.showReferences && registry.getByGuid && registry.readAssetDocument) {
    const { showReferences, getByGuid } = registry;
    const candidates = new Set<string>();
    const referencing = (guid: string) => {
      for (const inbound of showReferences.call(registry, guid).inbound) candidates.add(inbound);
    };
    referencing(ownerGuid);
    const assets = registry.list?.() ?? [];
    // Subclasses inherit the member, so they and the assets that reference them can use it too.
    const classIds = new Set(targets.flatMap((target) => referenceTargetClassId(target) ?? []));
    if (classIds.size > 0 && input.parentOf) {
      for (const asset of assets) {
        if (asset.header.type !== "Class" || asset.header.guid === ownerGuid) continue;
        const ancestry = walkAncestry(classIdFromClassAsset(asset), input.parentOf);
        if (!ancestry.some((id) => classIds.has(id))) continue;
        candidates.add(asset.header.guid);
        referencing(asset.header.guid);
      }
    }
    if (input.includeAllScripts) {
      for (const asset of assets) if (SCRIPT_ASSET_TYPES.has(asset.header.type)) candidates.add(asset.header.guid);
    }
    for (const guid of [...candidates].sort()) {
      const asset = getByGuid.call(registry, guid);
      if (!asset || seen.has(asset.path) || asset.placeholder) continue;
      seen.add(asset.path);
      if (!openByPath.has(asset.path)) toRead.push(asset);
    }
  }
  if (!registry?.readAssetDocument || toRead.length === 0) return countMemberReferences(targets, documents, options);
  return readCandidates(registry, toRead, signal).then(({ read, unchecked }) => {
    signal?.throwIfAborted();
    return countMemberReferences(targets, [...documents, ...read], { ...options, unchecked });
  });
}

/** Closed candidates as stored; one that cannot be read or decoded counts as unchecked. */
async function readCandidates(
  registry: MemberReferenceRegistry,
  assets: readonly IndexedAsset[],
  signal: AbortSignal | undefined,
): Promise<{ read: MemberReferenceDocument[]; unchecked: number }> {
  const read: MemberReferenceDocument[] = [];
  let unchecked = 0;
  for (const asset of assets) {
    signal?.throwIfAborted();
    try {
      const stored = await registry.readAssetDocument!(asset.header.guid, { signal });
      read.push({
        assetGuid: asset.header.guid,
        assetName: asset.header.name,
        isThisAsset: false,
        selfClassId: selfClassIdOf(asset),
        content: stored.payload,
      });
    } catch (error) {
      signal?.throwIfAborted();
      void error;
      unchecked += 1;
    }
  }
  return { read, unchecked };
}
