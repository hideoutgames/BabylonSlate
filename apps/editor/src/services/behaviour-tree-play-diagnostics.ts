import { documentId } from "@haptic/core";
import { parseBehaviourTreeDocument, parseBlackboardDocument, validateBehaviourTree } from "@haptic/behaviour-tree";
import type { Diagnostic } from "@haptic/scripting";

/** The registry fields the check reads. */
type TreeAsset = { path: string; header: { guid: string; type: string } };

/**
 * Behaviour Tree validation for Play and Compile: every tree among `assets` (only those in `requiredGuids` when it is
 * given, as Play's closure), each checked against its Blackboard's keys, as the tree's editor checks it. Rows name
 * the tree's asset and document, so they group under it and open it. `read` returns a document's content, open or
 * stored; a tree or Blackboard that cannot be read is left to the loader that reports it.
 */
export async function behaviourTreePlayDiagnostics(
  assets: readonly TreeAsset[],
  read: (kind: "behaviour-tree" | "blackboard", path: string) => Promise<unknown>,
  requiredGuids?: ReadonlySet<string>,
): Promise<Diagnostic[]> {
  const trees = assets.filter((asset) => asset.header.type === "BehaviourTree" && (!requiredGuids || requiredGuids.has(asset.header.guid)));
  const pathByGuid = new Map(assets.map((asset) => [asset.header.guid, asset.path]));
  const results = await Promise.all(trees.map(async (asset) => {
    const tree = parseBehaviourTreeDocument(await read("behaviour-tree", asset.path).catch(() => null));
    if (!tree) return [];
    const blackboardPath = tree.blackboardGuid ? pathByGuid.get(tree.blackboardGuid) : undefined;
    const blackboard = blackboardPath ? parseBlackboardDocument(await read("blackboard", blackboardPath).catch(() => null)) : null;
    return validateBehaviourTree(tree, {
      assetGuid: asset.path,
      graphId: documentId({ kind: "behaviour-tree", path: asset.path }),
      ...(blackboard ? { blackboardKeyEntries: blackboard.keys } : {}),
    });
  }));
  return results.flat();
}
