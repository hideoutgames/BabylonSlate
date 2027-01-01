/**
 * Which functions of a graph Class, or of a Scene's or Scene Layer's script, wait, for the header a save writes (`ClassHeaderContext`): the latent analysis
 * the graph compile and the Call node use (`editorLatentFunctions`: Delay and other latent nodes, async Execute Script,
 * Calls of functions that wait, `async` Code methods), over that graph and the saved headers of the other Classes, Scenes and Scene Layers.
 * Code then declares and receives such a function as returning a Promise. Also which of a Function Library's functions need
 * a running game (`libraryFunctionNeedsGame`), which a Call in an editor tool's graph warns of while the library is closed.
 */
import { isEditorGraphClass, isFunctionLibraryClass, type SerializedGraph } from "@haptic/core";
import { classIdFromClassAsset, classParentLookup, type ClassAssetRef } from "../lib/class-asset-lookup";
import { libraryFunctionNeedsGame } from "../lib/editor-tool-nodes";
import { classGraphFromHeaderPayload } from "../lib/logic-graph-document";
import { editorLatentFunctions } from "./graph-class-symbols";
import { defaultNodeRegistry } from "./graph-hydration";
import { embeddedScriptGraphs } from "../lib/scene-layer-script-graphs";
import type { ClassHeaderContext } from "./class-function-facts";

interface ProjectClasses {
  graphs: Readonly<Record<string, SerializedGraph>>;
  parentOf: (id: string) => string | null;
}

// The registry keeps its list while its catalog is unchanged, so saves in a row read the headers once.
const projects = new WeakMap<ReadonlyArray<ClassAssetRef>, ProjectClasses>();

function projectClasses(assets: ReadonlyArray<ClassAssetRef>): ProjectClasses {
  let project = projects.get(assets);
  if (!project) {
    const graphs: Record<string, SerializedGraph> = embeddedScriptGraphs(assets, []);
    for (const asset of assets) {
      if (asset.header.type !== "Class" && asset.header.type !== "Code") continue;
      const classId = classIdFromClassAsset(asset);
      graphs[classId] ??= classGraphFromHeaderPayload(asset.header.payload);
    }
    project = { graphs, parentOf: classParentLookup(assets) };
    projects.set(assets, project);
  }
  return project;
}

/**
 * The header context of the graph Class `classId` saved with `graph` and parent `parentClass`, against `assets` (the
 * registry's headers; the Class's own saved header is left out, as `graph` replaces it).
 */
export function classHeaderContextForSave(
  classId: string,
  graph: SerializedGraph,
  parentClass: string | null | undefined,
  assets: ReadonlyArray<ClassAssetRef> = [],
): ClassHeaderContext {
  const project = projectClasses(assets);
  const { [classId]: _saved, ...otherClassGraphs } = project.graphs;
  void _saved;
  const parentOf = (id: string) => (id === classId ? parentClass ?? "Object" : project.parentOf(id));
  const registry = defaultNodeRegistry();
  const gameFunctions = new Map<string, string>();
  if (isFunctionLibraryClass(classId, parentOf) && !isEditorGraphClass(classId, parentOf)) {
    for (const member of graph.members ?? []) {
      const needs = member.kind === "function" ? libraryFunctionNeedsGame(classId, member.name, { ...otherClassGraphs, [classId]: graph }, parentOf, registry) : undefined;
      if (needs) gameFunctions.set(member.name, needs);
    }
  }
  return { classId, latentFunctions: editorLatentFunctions(registry, { classId, graph, otherClassGraphs, parentOf }), registry, gameFunctions };
}
