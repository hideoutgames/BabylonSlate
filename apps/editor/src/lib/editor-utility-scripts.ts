import type { ScriptBundleEntry } from "@haptic/bridge";
import { isEditorOnlyAsset, isFunctionLibraryClass, type SerializedGraph } from "@haptic/core";
import { EngineObject, hydrateClassVariableValue, variableKey, type ClassRegistry } from "@haptic/object-model";
import type { CompiledScript, ScriptHost } from "@haptic/runtime";
import { classIdForGraphPath } from "../services/script-compiler";
import { libraryCallOf } from "./editor-tool-nodes";

export const EDITOR_UTILITY_EVENTS = {
  beginPlay: "onEditorBeginPlay",
  startup: "onEditorStartup",
  sceneOpen: "onSceneOpen",
  sceneSaved: "onSceneSaved",
  shutdown: "onEditorShutdown",
} as const;

export const EDITOR_UTILITY_LIFECYCLE_EVENT =
  "haptic:editor-utility-lifecycle";

export function emitEditorUtilityLifecycle(event: string): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent(EDITOR_UTILITY_LIFECYCLE_EVENT, { detail: { event } }),
  );
}

/** The class ids of the functions the graphs of `content` call, its functions' graphs included. */
export function calledClassIds(content: SerializedGraph): Set<string> {
  const ids = new Set<string>();
  for (const nodes of [content.nodes, ...Object.values(content.functionGraphs ?? {}).map((graph) => graph.nodes)]) {
    for (const node of nodes) {
      const called = libraryCallOf(typeof node.data.__nodeType === "string" ? node.data.__nodeType : node.type, node.data);
      if (called) ids.add(called.classId);
    }
  }
  return ids;
}

/**
 * The graphs of `classIds` an editor tool runs: editor-only ones, and the Function Libraries they call. Each comes with
 * its header parent, which it compiles and registers under.
 */
export function selectEditorUtilityGraphs(
  graphs: ReadonlyArray<{ path: string; content: SerializedGraph }>,
  options: {
    headers: Record<string, { type: string; parentClass?: string | null }>;
    parentOf: (id: string) => string | null | undefined;
    classIds: ReadonlySet<string>;
  },
): Array<{ path: string; content: SerializedGraph; parentClassId: string | null }> {
  return graphs.flatMap((graph) => {
    const header = options.headers[graph.path];
    if (!header || !(isEditorOnlyAsset(header, options.parentOf) || isFunctionLibraryClass(header.parentClass, options.parentOf))) return [];
    // Class pickers register path class ids, so a display name never matches.
    if (!options.classIds.has(classIdForGraphPath(graph.path))) return [];
    return [{ ...graph, parentClassId: header.parentClass ?? null }];
  });
}

/**
 * The objects a started editor ScriptHost runs its Editor Utility events on: one per registered Editor Utility
 * Object class it loaded, created with its class's variable defaults, so a variable keeps what an event wrote for
 * the host's life. Registers every loaded class in `classes` (the host's registry) under its parent first, so an
 * object inherits its loaded parents' variables and events.
 */
export function createEditorUtilityObjects(
  classes: ClassRegistry,
  scripts: readonly Pick<CompiledScript, "classId" | "parentClassId" | "variables" | "implementedInterfaces">[],
  registeredClassIds: readonly string[],
): Map<string, EngineObject> {
  const pending = new Map(scripts.map((script) => [script.classId, script]));
  // A class registers once its parent has: a loaded parent first, else an engine class.
  while (pending.size > 0) {
    const ready = [...pending.values()].filter((script) => !pending.has(script.parentClassId ?? ""));
    for (const script of ready.length > 0 ? ready : [...pending.values()]) {
      pending.delete(script.classId);
      const parent = script.parentClassId?.trim();
      classes.ensure({
        id: script.classId,
        parentClassId: parent && classes.has(parent) ? parent : "Object",
        kind: "object",
        variables: (script.variables ?? []).map((variable) => ({ ...variable })),
        implementedInterfaces: [...(script.implementedInterfaces ?? [])],
      });
    }
  }
  const loaded = new Set(scripts.map((script) => script.classId));
  const objects = new Map<string, EngineObject>();
  for (const classId of registeredClassIds) {
    const id = classId.trim();
    if (!loaded.has(id) || objects.has(id)) continue;
    const variables: Record<string, unknown> = {};
    for (const variable of classes.inheritedVariables(id)) {
      const value = hydrateClassVariableValue(variable);
      if (value !== undefined) variables[variableKey(variable)] = value;
    }
    objects.set(id, new EngineObject({ classId: id, variables, implementedInterfaces: classes.inheritedInterfaces(id) }));
  }
  return objects;
}

/**
 * What the compiled `scripts` run, as text: equal for two compiles that would run the same. Left out is what only
 * names their authoring for diagnostics: the class, the anchors and each entry's node and title.
 */
export function editorUtilityScriptsKey(scripts: readonly ScriptBundleEntry[]): string {
  // By id: Code assets compile in the registry's order, which a save changes.
  const ordered = [...scripts].sort((a, b) => a.classId < b.classId ? -1 : a.classId > b.classId ? 1 : 0);
  return JSON.stringify(ordered.map((script) => ({
    ...script, className: undefined, anchors: undefined,
    entryPoints: script.entryPoints?.map((entry) => ({ ...entry, nodeId: undefined, graphId: undefined, title: undefined })),
  })));
}

/**
 * What the Output Log says of a listed class that has no script to run: one that does not compile, and one whose asset is
 * gone or no longer an Editor Utility Object.
 */
export const editorUtilityNotStartedMessage = (classId: string) =>
  `Editor Utility Object ${classId} did not start: it is missing or does not compile. Open it to fix its errors and choose Restart Tools in the toolbar, or remove it from the list in Project Settings > General.`;

/** What the Output Log says of a running tool that Restart Tools left as it was, because its code does not compile now. */
export const editorUtilityKeptMessage = (classId: string) =>
  `Editor Utility Object ${classId} was not restarted and runs on as it was: its code does not compile. Fix its errors and choose Restart Tools again.`;

/**
 * The class that keeps `classId` from starting with `scripts`: itself or a project parent among `failures` (the classes
 * that did not compile). Null when it can start, or when it is not there at all.
 */
export function editorUtilityFailure(
  classId: string,
  scripts: readonly Pick<ScriptBundleEntry, "classId" | "parentClassId">[],
  failures: ReadonlyMap<string, string>,
): string | null {
  const parents = new Map(scripts.map((script) => [script.classId, script.parentClassId ?? null]));
  const seen = new Set<string>();
  for (let id: string | null | undefined = classId; id && !seen.has(id); id = parents.get(id)) {
    if (failures.has(id)) return id;
    seen.add(id);
  }
  return null;
}

/**
 * Whether starting the `registered` tools with `scripts` would change what runs: one that is not running could start, one
 * that runs has other code of its own, its parents or a library, or is gone. A tool that `failures` keep from starting
 * changes nothing, unless it did not fail when the tools were last started (`failed`): then its errors are still to be
 * told. Nor does a library among them: the tools keep the one they run. `running` gives the scripts a tool runs with, or null.
 */
export function editorUtilitiesDiffer({ registered, scripts, failures, failed, running }: {
  registered: readonly string[];
  scripts: readonly ScriptBundleEntry[];
  failures: ReadonlyMap<string, string>;
  failed: ReadonlySet<string>;
  running: (classId: string) => readonly ScriptBundleEntry[] | null;
}): boolean {
  const compiled = new Set(scripts.map((script) => script.classId));
  /** What `classId` runs of `from`: not the other tools, unless it extends one. */
  const own = (classId: string, from: readonly ScriptBundleEntry[]) => {
    const parents = new Map(from.map((script) => [script.classId, script.parentClassId ?? null]));
    const lineage = new Set<string>();
    for (let id: string | null | undefined = classId; id && !lineage.has(id); id = parents.get(id)) lineage.add(id);
    return editorUtilityScriptsKey(from.filter((script) => !failures.has(script.classId) && (lineage.has(script.classId) || !registered.includes(script.classId))));
  };
  return registered.some((classId) => {
    const now = running(classId);
    if (editorUtilityFailure(classId, scripts, failures) !== null) return now !== null && !failed.has(classId);
    if (!compiled.has(classId)) return now !== null;
    return now === null || own(classId, scripts) !== own(classId, now);
  });
}

/** Runs `event` once on each Editor Utility Object (`createEditorUtilityObjects`). */
export function fireEditorUtilityEvent(
  host: Pick<ScriptHost, "invokeEvent">,
  objects: ReadonlyMap<string, EngineObject>,
  event: string,
): void {
  for (const [classId, self] of objects) {
    host.invokeEvent(classId, event, self);
  }
}

/**
 * An editor ScriptHost's Delay nodes. `stop`, once On Editor Shutdown has run, drops every waiting Delay and any
 * later one, or those of one object alone, so no graph carries on in a closed project or beside the utilities that
 * replaced it.
 */
export function createEditorUtilityDelays(): { delay: (seconds: number, owner?: object | null) => Promise<void>; stop: (owner?: object) => void } {
  const timers = new Map<ReturnType<typeof setTimeout>, object | null>();
  const ended = new WeakSet<object>();
  let stopped = false;
  return {
    delay: (seconds, owner = null) => new Promise((resolve) => {
      if (stopped || (owner && ended.has(owner))) return;
      const timer = setTimeout(() => {
        timers.delete(timer);
        resolve();
      }, Math.max(0, seconds) * 1000);
      timers.set(timer, owner);
    }),
    stop: (owner) => {
      if (owner) ended.add(owner);
      else stopped = true;
      for (const [timer, of] of timers) {
        if (owner && of !== owner) continue;
        clearTimeout(timer);
        timers.delete(timer);
      }
    },
  };
}

/** Events to fire after the in-process host loads registered EUO graphs. */
export function editorUtilityBootEvents(hasOpenScene: boolean): string[] {
  const events: string[] = [
    EDITOR_UTILITY_EVENTS.beginPlay,
    EDITOR_UTILITY_EVENTS.startup,
  ];
  if (hasOpenScene) events.push(EDITOR_UTILITY_EVENTS.sceneOpen);
  return events;
}

export function shutdownEditorUtilityHost(
  host: Pick<ScriptHost, "invokeEvent"> | null,
  objects: ReadonlyMap<string, EngineObject>,
  started: boolean,
): void {
  if (!host || !started) return;
  fireEditorUtilityEvent(host, objects, EDITOR_UTILITY_EVENTS.shutdown);
}
