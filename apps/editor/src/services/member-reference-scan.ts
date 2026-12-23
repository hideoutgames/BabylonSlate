/**
 * Finds the assets that may reference a member and counts the references in
 * them (`member-references.ts`). Candidates are the asset itself, every open
 * document whose content is loaded (in its unsaved state), the assets whose
 * stored header dependencies name it (`AssetRegistry.showReferences`), and,
 * for a Class, its subclasses and the assets that reference those. Targets
 * that saved dependencies cannot attribute (Save Game fields, Script Interface
 * methods, Timeline Custom Event Tracks) also read every asset that holds
 * scripts. Closed candidates, and open tabs not loaded yet (restored tabs are
 * metadata only until shown), are read from storage; one that cannot be read
 * is counted as unchecked instead of failing the delete.
 */
import type { AssetRegistry, IndexedAsset, StoredValueTypes } from "@haptic/assets";
import { CODE_ASSET_TYPE, isClassAssetType, isCodeAssetPath } from "@haptic/core";
import { walkAncestry } from "@haptic/editor-kit";
import { mergeEngineTypeSchemas } from "@haptic/scripting";
import { classIdFromClassAsset, classParentLookup } from "../lib/class-asset-lookup";
import { defaultNodeRegistry } from "./graph-hydration";
import {
  countMemberReferences,
  documentsScanOptions,
  isDocumentLocalTarget,
  rewriteTypeMemberValues,
  referenceTargetClassId,
  type MemberReferenceDocument,
  type MemberReferenceOptions,
  type MemberReferenceResult,
  type MemberReferenceSlot,
  type MemberReferenceTarget,
  type TypeMemberRemoval,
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
  /**
   * With one `enumMember` target: what a delete sets its values to. The result
   * then also says how many Map entries keep the member as their key
   * (`keptMapKeys`), because their Map already has this one.
   */
  enumReplacement?: string;
  signal?: AbortSignal;
};

export type MemberReferenceScanResult = MemberReferenceResult & { keptMapKeys?: number };

const SCRIPT_ASSET_TYPES = new Set(["Class", "Scene", "SceneLayer", "AnimationGraph2D", "AnimationGraph3D"]);

/**
 * Targets whose users record no dependency on the owning asset: Save Game
 * field nodes bind to the project default by field id, Call Interface nodes
 * name the interface only in node data, and Timeline clip dispatcher nodes
 * name the clip by class id. Their candidates are every asset holding scripts.
 */
const UNINDEXED_TARGET_KINDS = new Set<MemberReferenceTarget["kind"]>(["saveField", "interfaceMethod", "timelineTrack"]);

/**
 * Asset types through which a value of a type can reach other documents: they declare typed slots (variables, fields,
 * keys, pins) that documents depending on them hold values of. A document of any other type holds values but nothing
 * else holds values typed through it.
 */
const TYPE_CARRIER_TYPES = new Set(["Enum", "Structure", "DataDefinition", "Class", CODE_ASSET_TYPE, "Prefab", "Blackboard", "ScriptInterface",
  "GlobalEvent", "AnimationGraph2D", "AnimationGraph3D", "Timeline"]);

/**
 * Every asset that can hold a value of the Enum or Structure `guid`: the assets depending on it, and transitively the
 * assets depending on those that declare slots typed by it (`TYPE_CARRIER_TYPES`): a Scene holding a value of a
 * Class variable, a Behaviour Tree setting a key of a Blackboard, a Data Tree typed by a Data Definition whose field
 * is a Structure holding the Enum. Code assets list their fields' types on their header, not as dependencies, so a
 * Code asset whose header names `guid` is one too. Reads only the registry's index.
 */
export function typedValueHolderGuids(
  registry: Pick<AssetRegistry, "showReferences" | "getByGuid" | "list">,
  guid: string,
): string[] {
  const found = new Set<string>();
  const queue = [guid];
  for (const asset of registry.list()) {
    if (asset.header.type === CODE_ASSET_TYPE && JSON.stringify(asset.header.payload ?? {}).includes(JSON.stringify(guid))) queue.push(asset.header.guid);
  }
  while (queue.length > 0) {
    const next = queue.shift()!;
    if (found.has(next)) continue;
    found.add(next);
    const type = registry.getByGuid(next)?.header.type;
    if (next !== guid && (!type || !TYPE_CARRIER_TYPES.has(type))) continue;
    for (const inbound of registry.showReferences(next).inbound) if (!found.has(inbound)) queue.push(inbound);
  }
  found.delete(guid);
  return [...found].sort();
}

/** Pins from the node catalog, as hydration builds them, for nodes saved without `__pins`. */
function catalogPins(nodeType: string, data: Record<string, unknown>) {
  return defaultNodeRegistry().get(nodeType)?.pins(data).map((pin) => ({ id: pin.id, direction: pin.direction, type: pin.type }));
}

/** What the scan and the value rewrite read from the registry: catalog pins, stored Class variables, Structure fields and Blackboard keys. */
export function registryReferenceOptions(assets: readonly IndexedAsset[]): MemberReferenceOptions {
  return {
    graphPins: catalogPins, classVariables: headerClassVariables(assets), structFields: headerStructFields(assets),
    blackboardKeys: headerBlackboardKeys(assets),
  };
}

/** Class variables from stored Class and Code headers, for actors whose Class is not among the scanned documents. */
function headerClassVariables(assets: readonly IndexedAsset[]): (classId: string) => MemberReferenceSlot[] | undefined {
  const byClass = new Map<string, MemberReferenceSlot[]>();
  for (const asset of assets) {
    if (!isClassAssetType(asset.header.type)) continue;
    const variables = (asset.header.payload as { variables?: unknown } | undefined)?.variables;
    if (Array.isArray(variables)) byClass.set(classIdFromClassAsset(asset), variables as MemberReferenceSlot[]);
  }
  return (classId) => byClass.get(classId);
}

/** Structure and Data Definition fields from stored headers, to look inside values typed by them. */
function headerStructFields(assets: readonly IndexedAsset[]): (guid: string) => MemberReferenceSlot[] | undefined {
  const byGuid = new Map<string, MemberReferenceSlot[]>();
  for (const asset of assets) {
    if (asset.header.type !== "Structure" && asset.header.type !== "DataDefinition") continue;
    const fields = (asset.header.payload as { fields?: unknown } | undefined)?.fields;
    if (Array.isArray(fields)) byGuid.set(asset.header.guid, fields as MemberReferenceSlot[]);
  }
  return (guid) => byGuid.get(guid);
}

/** Blackboard keys from stored headers, for the values Behaviour Trees hold of them. */
function headerBlackboardKeys(assets: readonly IndexedAsset[]): NonNullable<MemberReferenceOptions["blackboardKeys"]> {
  const byGuid = new Map(assets.flatMap(({ header }) => header.type === "Blackboard" && Array.isArray(header.payload.keys)
    ? [[header.guid, header.payload.keys as Array<{ name: string }>] as const] : []));
  return (guid) => byGuid.get(guid);
}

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
): MemberReferenceScanResult | Promise<MemberReferenceScanResult> {
  const { owner, targets, registry, signal } = input;
  const ownerAsset = registry?.getByPath?.(owner.path);
  const ownerGuid = ownerAsset?.header.guid ?? owner.path;
  const listed = registry?.list?.() ?? [];
  const options: MemberReferenceOptions = {
    ...registryReferenceOptions(listed),
    parentOf: input.parentOf,
    deletedFunctionIds: input.deletedFunctionIds,
  };
  const count = (documents: readonly MemberReferenceDocument[], unchecked?: number): MemberReferenceScanResult => {
    const result = countMemberReferences(targets, documents, { ...options, unchecked });
    const [target] = targets;
    if (input.enumReplacement === undefined || targets.length !== 1 || target?.kind !== "enumMember") return result;
    const kept = rewriteTypeMemberValues({ target, replacement: input.enumReplacement }, documents, options, { includeUnchanged: true });
    return { ...result, keptMapKeys: kept.reduce((sum, entry) => sum + entry.keptMapKeys, 0) };
  };
  const documents: MemberReferenceDocument[] = [{
    assetGuid: ownerGuid,
    assetName: owner.name,
    isThisAsset: true,
    selfClassId: owner.selfClassId ?? selfClassIdOf(ownerAsset),
    content: owner.content,
  }];
  if (targets.every(isDocumentLocalTarget)) return count(documents);

  // Open documents are scanned as they are now, saved or not. A restored tab
  // holds no content until it is shown, so it is read from storage like a closed asset.
  const loaded = input.openDocuments.filter((doc) => doc.content !== null && doc.content !== undefined);
  const openByPath = new Map(loaded.map((doc) => [doc.ref.path, doc]));
  const seen = new Set<string>([owner.path]);
  for (const doc of loaded) {
    if (seen.has(doc.ref.path)) continue;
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
    // An Enum member's or Structure field's values sit in every document that can hold a value of the type.
    if (targets.some((target) => target.kind === "enumMember" || target.kind === "structField") && registry.list) {
      for (const holder of typedValueHolderGuids(registry as Pick<AssetRegistry, "showReferences" | "getByGuid" | "list">, ownerGuid)) candidates.add(holder);
    }
    const assets = listed;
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
    if (input.includeAllScripts || targets.some((target) => UNINDEXED_TARGET_KINDS.has(target.kind))) {
      for (const asset of assets) if (SCRIPT_ASSET_TYPES.has(asset.header.type)) candidates.add(asset.header.guid);
    }
    for (const guid of [...candidates].sort()) {
      const asset = getByGuid.call(registry, guid);
      if (!asset || seen.has(asset.path) || asset.placeholder) continue;
      seen.add(asset.path);
      if (!openByPath.has(asset.path)) toRead.push(asset);
    }
  }
  if (!registry?.readAssetDocument || toRead.length === 0) return count(documents);
  return readCandidates(registry, toRead, signal).then(({ read, unchecked }) => {
    signal?.throwIfAborted();
    return count([...documents, ...read], unchecked);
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

type ReferenceAssets = Pick<AssetRegistry, "list" | "getByPath"> | null;
type OpenReferenceDocuments = ReadonlyArray<{ ref: { path: string; label?: string }; content: unknown }>;

function asReferenceDocument(registry: ReferenceAssets, path: string, content: unknown): MemberReferenceDocument {
  const asset = registry?.getByPath(path);
  return { assetGuid: asset?.header.guid ?? path, assetName: asset?.header.name ?? path, isThisAsset: false, selfClassId: selfClassIdOf(asset), content };
}

/** The types stored values have by the registry and by the open documents as they are now. */
function currentReferenceOptions(registry: ReferenceAssets, openDocuments: OpenReferenceDocuments): MemberReferenceOptions {
  const assets = registry?.list() ?? [];
  return documentsScanOptions(
    openDocuments.flatMap((doc) => doc.content ? [asReferenceDocument(registry, doc.ref.path, doc.content)] : []),
    { ...registryReferenceOptions(assets), parentOf: classParentLookup(assets) },
  );
}

/**
 * Rewrites one document's stored values that hold a deleted Enum member or Structure field, as the delete does
 * (`rewriteTypeMemberValues`), typed by the registry and by the open documents as they are now. `null` content:
 * nothing to rewrite. `keptMapKeys`: Map entries that keep the member as their key.
 */
export function typeMemberValueRewriter(
  removal: TypeMemberRemoval,
  registry: ReferenceAssets,
  openDocuments: OpenReferenceDocuments,
): (content: unknown, path: string) => { content: unknown; keptMapKeys: number } {
  const options = currentReferenceOptions(registry, openDocuments);
  return (content, path) => {
    const [result] = rewriteTypeMemberValues(removal, [asReferenceDocument(registry, path, content)], options, { includeUnchanged: true });
    return { content: result && result.count > 0 ? result.content : null, keptMapKeys: result?.keptMapKeys ?? 0 };
  };
}

/**
 * What types the Class references in the stored values of the document at a path (`replaceClassAssetReferences`): the
 * registry and the open documents as they are now. A rename asks for it before it changes the class ids it goes by.
 */
export function storedValueTypes(registry: ReferenceAssets, openDocuments: OpenReferenceDocuments = []): (path: string) => StoredValueTypes {
  const options = currentReferenceOptions(registry, openDocuments);
  const parentOf = options.parentOf ?? (() => null);
  const assets = registry?.list() ?? [];
  const graphClasses = new Set(assets.flatMap(({ header }) => (header.type === "Class" ? [header.guid] : [])));
  const codeNamesClass = (guid: string) => graphClasses.has(guid);
  const parents = new Map(assets.map((asset) => [asset.path, asset.header.parentClass] as const));
  const engineStructs = mergeEngineTypeSchemas().structs;
  const variables = new Map<string, readonly MemberReferenceSlot[]>();
  const shared: StoredValueTypes = {
    definitionFields: (guid) => options.structFields?.(guid) ?? engineStructs[guid]?.fields,
    classVariables: (classId) => {
      let slots = variables.get(classId);
      if (!slots) variables.set(classId, slots = walkAncestry(classId, parentOf).flatMap((id) => options.classVariables?.(id) ?? []));
      return slots;
    },
    graphPins: (type, data) => options.graphPins?.(typeof data.__nodeType === "string" ? data.__nodeType : type, data),
    blackboardKeys: options.blackboardKeys,
  };
  return (path) => ({ ...shared, parentClass: parents.get(path), ...(isCodeAssetPath(path) ? { codeNamesClass } : {}) });
}
