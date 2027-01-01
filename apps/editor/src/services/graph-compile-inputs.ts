/**
 * What a project's graphs compile against, for Play, Simulation, Compile on Save, Preview Build, packaging and the
 * editor's utilities. A catalog added here reaches all of them, so none can compile a node differently for want of one.
 */
import type { ProjectDocument } from "@haptic/core";
import type { TypeSchemas } from "@haptic/scripting";
import { collectAnimGraphCatalog } from "../lib/anim-graph-catalog";
import { collectDataGraphAssets } from "../lib/data-graph";
import { collectGlobalEventCatalog } from "../lib/global-event-catalog";
import { classParentLookup } from "../lib/class-asset-lookup";
import { inputAssetCatalog } from "../lib/input-asset-catalog";
import {
  collectClassGraphsForPalette,
  collectGraphTypeAssets,
  collectScriptInterfacesForPalette,
  typeSchemasFromGraphAssets,
} from "../lib/logic-graph-document";
import { loadProjectSaveGameDefinition } from "../lib/save-game-catalog";
import { embeddedScriptGraphs } from "../lib/scene-layer-script-graphs";
import { typeScriptStripperFor } from "../lib/typescript-strip";
import { classIdForGraphPath, type CodeGraphCompileClass, type GraphDocumentsCompileOptions } from "./script-compiler";

/** An asset as a compile reads it: its header, whose payload lists what the asset's own document declares. */
export type GraphCompileAsset = {
  path: string;
  header: { guid: string; type: string; name: string; parentClass?: string | null; payload?: Record<string, unknown> };
};

/** The project settings generated code depends on. */
export type GraphCompileSettings = {
  tags?: ProjectDocument["settings"]["tags"];
  saveGame?: { definitionGuid?: string | null } | null;
};

export interface GraphCompileInputs {
  typeSchemas: TypeSchemas;
  /** The options of `compileGraphDocuments`: Classes, and Scene and Scene Layer scripts. */
  classes: GraphDocumentsCompileOptions & Required<Pick<GraphDocumentsCompileOptions,
    "spawnClassGraphs" | "scriptInterfaces" | "animGraphs" | "inputAssets" | "globalEvents" | "dataAssets">>;
  /** The options of `compileAnimGraphScripts`. */
  animations: GraphDocumentsCompileOptions;
}

/**
 * The whole option set of a compile of `scripts`. The caller adds only what is its own: a Simulation's probes, leaving
 * out Development Only nodes, a cache, and what happens to a graph that does not compile.
 */
export async function graphCompileInputs({ assets, documents, settings, loadDocument, codeClasses, scripts }: {
  /** Every asset the compile may name, with its enabled plugins' ones. */
  assets: readonly GraphCompileAsset[];
  /** Documents whose content is newer than their asset's header: the open tabs. */
  documents: readonly { ref: { kind: string; path: string }; content: unknown }[];
  settings: GraphCompileSettings | null | undefined;
  /** Reads the Save Game, whose header does not hold all of it. */
  loadDocument: (kind: "save-game", path: string) => Promise<unknown>;
  /**
   * The Code classes the game runs with (`codeGraphCompileClasses`). The export leaves them out: its Code compiles with
   * these inputs first, and it then gives the graphs' compile only the classes it ships.
   */
  codeClasses?: readonly CodeGraphCompileClass[];
  /** What will be compiled, for the TypeScript in its Execute Script nodes. */
  scripts: unknown;
}): Promise<GraphCompileInputs> {
  const openDocuments = [...documents];
  const typeSchemas = typeSchemasFromGraphAssets(collectGraphTypeAssets({ assets, openDocuments }));
  const animations = {
    inputAssets: inputAssetCatalog(assets, documents),
    globalEvents: collectGlobalEventCatalog(assets, documents),
    // Get and Set Save nodes compile with their field's current type.
    saveGameDefinition: await loadProjectSaveGameDefinition(settings?.saveGame?.definitionGuid, assets, openDocuments, typeSchemas, loadDocument),
    dataAssets: collectDataGraphAssets(assets, documents),
    ...typeSchemas,
    tagRegistry: settings?.tags,
    // Implementations and Call Interface nodes follow their interfaces by id.
    scriptInterfaces: collectScriptInterfacesForPalette({ assets, openDocuments }),
    // A Call of an `async` Code method waits for it.
    codeClasses,
    // Spawn nodes and Calls take the inputs of Classes that are not compiled with them, such as those Play loads on demand,
    // and what a caller compiles to depends on every script that could answer it: a Scene's or Scene Layer's too.
    spawnClassGraphs: { ...embeddedScriptGraphs(assets, openDocuments), ...collectClassGraphsForPalette({ assets, openDocuments, classIdForPath: classIdForGraphPath }) },
    classParentOf: classParentLookup(assets),
    // Loaded only when a body needs it; the same transform compiles every document.
    transformScriptBody: await typeScriptStripperFor(scripts),
  };
  return {
    typeSchemas,
    animations,
    classes: {
      ...animations,
      // Anim Graph Variable nodes compile with the Enum of the variable they name.
      animGraphs: collectAnimGraphCatalog(assets, documents),
    },
  };
}
