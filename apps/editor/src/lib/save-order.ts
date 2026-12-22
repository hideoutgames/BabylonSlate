import { parseSceneLayerActorSwitcherEntry, type SerializedGraph } from "@haptic/core";
import type { OpenDocument } from "../services/document-service";
import { classIdForGraphPath } from "../services/script-compiler";
import { classParentLookup, type ClassAssetRef } from "./class-asset-lookup";

/** The kinds whose assets type the values that others hold, each before those that build on it. */
const TYPING_KINDS: readonly string[] = ["enum", "structure", "data-definition", "blackboard", "graph", "code"];
const typingRank = ({ ref }: OpenDocument): number =>
  TYPING_KINDS.includes(ref.kind) ? TYPING_KINDS.indexOf(ref.kind) : TYPING_KINDS.length;

/** The class id of a Class or Code document. */
const classIdOf = ({ ref }: OpenDocument): string | null =>
  ref.kind === "graph" || ref.kind === "code" ? classIdForGraphPath(ref.path) : null;

/** The Classes whose variables a Class holds values for besides its parent's: those of its components and Switcher entries. */
function heldClasses(content: OpenDocument["content"]): string[] {
  const { components, actorDefaults } = (content ?? {}) as Partial<SerializedGraph>;
  const entries = actorDefaults?.properties?.sceneLayerActors;
  return [
    ...(components ?? []).map(({ classId }) => classId),
    ...(Array.isArray(entries) ? entries : []).flatMap((entry) => parseSceneLayerActorSwitcherEntry(entry)?.classId ?? []),
  ];
}

/**
 * The order Save All writes `documents` in: what types values before what holds them. A file lists what its values name
 * by the types saved then (`assetHeaderDependencyMetadata`), and Play and an export load and ship by that list. A Class
 * therefore comes after its ancestors, and after the Classes of its components and Switcher entries and theirs.
 */
export function documentsInSaveOrder(documents: readonly OpenDocument[], assets: readonly ClassAssetRef[]): OpenDocument[] {
  const ranked = [...documents].sort((a, b) => typingRank(a) - typingRank(b));
  const classes = new Map(ranked.flatMap((doc) => {
    const classId = classIdOf(doc);
    return classId ? [[classId, doc] as const] : [];
  }));
  if (classes.size < 2) return ranked;
  const parentOf = classParentLookup(assets);
  const ordered: OpenDocument[] = [];
  const reached = new Set<OpenDocument>();
  const place = (doc: OpenDocument): void => {
    // Classes that hold each other keep the order they were reached in.
    if (reached.has(doc)) return;
    reached.add(doc);
    const classId = classIdOf(doc);
    if (classId) for (const held of [parentOf(classId), ...heldClasses(doc.content)]) {
      const lineage = new Set<string>();
      for (let current = held; current && !lineage.has(current); current = parentOf(current)) {
        lineage.add(current);
        const typing = classes.get(current);
        if (typing) place(typing);
      }
    }
    ordered.push(doc);
  };
  ranked.forEach(place);
  return ordered;
}
