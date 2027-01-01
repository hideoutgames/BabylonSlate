import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { DocumentKind } from "@haptic/core";
import { ScriptHost, type ScriptHostServices } from "@haptic/runtime";
import { ClassRegistry, type EngineObject } from "@haptic/object-model";
import { applyClipboardWrite, applyOpenUrl } from "@haptic/render";
import { deviceEnvironment } from "@haptic/vfs";
import { engineParentOf } from "@haptic/editor-kit";
import {
  useDocumentActions,
  useDocumentKindsRevision,
  useProjectState,
  useRegistryState,
} from "../context/document-context";
import { useEditorTools } from "../context/editor-tools-context";
import { usePlay, usePlayDiagnosticsActions } from "../context/play-context";
import { toolSourcesChanged, type ToolSourceAsset, type ToolSourceSnapshot } from "../lib/editor-tool-sources";
import {
  createEditorUtilityDelays,
  createEditorUtilityObjects,
  editorUtilityNotStartedMessage,
  EDITOR_UTILITY_EVENTS,
  EDITOR_UTILITY_LIFECYCLE_EVENT,
  editorUtilityBootEvents,
  editorUtilityScriptsKey,
  fireEditorUtilityEvent,
  shutdownEditorUtilityHost,
} from "../lib/editor-utility-scripts";
import { useAuthoringLock } from "../lib/use-authoring-lock";
import { createEditorDataReader } from "../services/editor-data-reader";
import { createEditorDataAuthoringApi } from "../services/editor-data-authoring";
import { createRegistryCatalogSource } from "../services/asset-catalog";
import { useProjectTrust } from "./use-project-trust";
import { useRegisteredEditorUtilities } from "./use-registered-editor-utilities";

/** What the Output Log says when a registered Editor Utility is held back by Workspace Trust. */
export const UNTRUSTED_EDITOR_UTILITIES_MESSAGE =
  "Editor Utilities did not start: this project is not trusted on this computer. Turn on Trust This Project in Project Settings to run them.";

/** The kinds of document a tool's code can come from (`editorToolSources`): its Class or Code, and what they compile with. */
const TOOL_SOURCE_KINDS: readonly DocumentKind[] = [
  "graph", "code", "enum", "structure", "data-definition", "data-tree", "script-interface", "global-event", "save-game", "input-action", "input-axis", "anim-graph-2d", "anim-graph-3d",
];
const NO_ASSETS: readonly ToolSourceAsset[] = [];
/** How long editing pauses before the tools are compiled to see whether they changed. */
const CHANGE_CHECK_DELAY_MS = 500;

function editorHostServices(
  appendLog: (line: string) => void,
  classRegistry: ClassRegistry,
  delay: ScriptHostServices["delay"],
): ScriptHostServices {
  return {
    classRegistry,
    log: (_severity, category, message) => {
      appendLog(`[${category}] ${message}`);
    },
    print: (message) => {
      appendLog(message);
    },
    destroyActor: () => {},
    executeConsoleCommand: () => ({
      success: false,
      output: "Console commands are not available in the editor ScriptHost.",
    }),
    delay,
    reportError: (error) => {
      console.error(error);
      appendLog(error instanceof Error ? error.message : String(error));
    },
  };
}

/** In-process ScriptHost for registered EditorUtilityObject classes. */
export function EditorUtilityRuntime() {
  const actions = useDocumentActions();
  const { compileEditorUtilityScripts, getOpenDocuments } = actions;
  const { projectDocument, projectName } = useProjectState();
  const { projectGuid, assetRegistry, registryEpoch } = useRegistryState();
  const { offerRestart } = useEditorTools();
  /** Moves with every edit, save, pull and move a tool's code could come from; most are of files no tool uses. */
  const editRevision = `${useDocumentKindsRevision(TOOL_SOURCE_KINDS)}:${registryEpoch}`;
  // What the data reader and authoring API read: actions and the registry.
  const documents = useMemo(() => ({ ...actions, assetRegistry }), [actions, assetRegistry]);
  const { appendLog } = usePlayDiagnosticsActions();
  // The host outlives renders: its callbacks read these at call time. Updated
  // after commit, never during render; open tabs come from the live getter.
  const latest = {
    appendLog,
    metadata: projectDocument?.metadata,
    buildNumber: projectDocument?.settings.appIdentity?.buildNumber ?? 1,
    compileScripts: compileEditorUtilityScripts,
    getOpenDocuments,
    documents,
    snapshot: (): ToolSourceSnapshot => ({
      open: new Map(getOpenDocuments().map((doc) => [doc.ref.path, doc.content])),
      assets: assetRegistry?.list() ?? NO_ASSETS,
    }),
  };
  const latestRef = useRef(latest);
  useLayoutEffect(() => {
    latestRef.current = latest;
  });
  const hostRef = useRef<ScriptHost | null>(null);
  /** The objects the host's events run on (`createEditorUtilityObjects`), once its scripts loaded. */
  const objectsRef = useRef<ReadonlyMap<string, EngineObject>>(new Map());
  const startedRef = useRef(false);
  /** Stops the host's Delays (`createEditorUtilityDelays`). */
  const stopDelaysRef = useRef<() => void>(() => {});
  /** Counts the restarts asked for. */
  const [restarts, setRestarts] = useState(0);
  /** What the running tools run (`editorUtilityScriptsKey`); null while none run. */
  const [running, setRunning] = useState<{ scripts: string } | null>(null);
  /** The tools' files at the compile looked at last, and which they were: null when it did not come to say. */
  const lookedAtRef = useRef<{ snapshot: ToolSourceSnapshot; sources: readonly string[] | null } | null>(null);
  /** A look compiles one at a time; `looks` counts those done, so an edit made meanwhile is looked at after it. */
  const lookingRef = useRef(false);
  const [looks, setLooks] = useState(0);
  /** Whether what the tools would run now differs from what they run. */
  const [changed, setChanged] = useState(false);
  // While a game runs or the project takes no edits, a tool started again could not do its work: it is offered after.
  const { playing, preparing } = usePlay();
  const authoringLocked = useAuthoringLock().readOnly;
  const held = playing || preparing || authoringLocked;
  const registeredKey = useRegisteredEditorUtilities().join("|");
  // Workspace Trust: Editor Utility graphs run project code in the editor, so they start only in a trusted project.
  const { ready: trustReady, trusted } = useProjectTrust();

  useEffect(() => {
    if (!projectName || !trustReady) {
      return;
    }
    if (!trusted) {
      // Registering a utility in an untrusted project says why nothing starts instead of doing nothing.
      if (registeredKey) latestRef.current.appendLog(UNTRUSTED_EDITOR_UTILITIES_MESSAGE);
      return;
    }
    let cancelled = false;
    const classes = new ClassRegistry();
    const delays = createEditorUtilityDelays();
    stopDelaysRef.current = delays.stop;
    const host = new ScriptHost({
      ...editorHostServices((line) => latestRef.current.appendLog(line), classes, delays.delay),
      data: createEditorDataReader(() => latestRef.current.documents, () => !cancelled),
      editorData: createEditorDataAuthoringApi(
        () => latestRef.current.documents,
        () => !cancelled,
      ),
      getAssetCatalog: createRegistryCatalogSource(() => latestRef.current.documents.assetRegistry),
      getProjectName: () => latestRef.current.metadata?.name ?? "",
      getProjectVersion: () => latestRef.current.metadata?.version ?? "",
      getBuildNumber: () => latestRef.current.buildNumber,
      environment: { ...deviceEnvironment(), inEditor: true, developmentBuild: true },
      copyToClipboard: (text) => applyClipboardWrite({ text }),
      openUrl: (url) => applyOpenUrl({ url }),
    });
    hostRef.current = host;
    // An edit made while these compile is a change to what then runs.
    const snapshot = latestRef.current.snapshot();
    let sources: readonly string[] | null = null;
    void latestRef.current.compileScripts().then(async (compiled) => {
      sources = compiled.sources;
      const { scripts } = compiled;
      for (const script of scripts) {
        // A replaced or unmounted host loads nothing further.
        if (cancelled) return;
        await host.load(script);
      }
      if (cancelled) return;
      const objects = createEditorUtilityObjects(classes, scripts, registeredKey.split("|"));
      objectsRef.current = objects;
      for (const classId of new Set(registeredKey.split("|"))) {
        if (classId && !objects.has(classId) && engineParentOf(classId) === undefined) latestRef.current.appendLog(editorUtilityNotStartedMessage(classId));
      }
      const hasOpenScene = latestRef.current.getOpenDocuments().some(
        (doc) => doc.ref.kind === "scene",
      );
      for (const event of editorUtilityBootEvents(hasOpenScene)) {
        fireEditorUtilityEvent(host, objects, event);
      }
      startedRef.current = true;
      if (!registeredKey) return;
      lookedAtRef.current = { snapshot, sources };
      setRunning({ scripts: editorUtilityScriptsKey(scripts) });
    }).catch((error: unknown) => {
      if (cancelled) return;
      latestRef.current.appendLog(`Editor utility scripts could not start: ${error instanceof Error ? error.message : String(error)}`);
      // Whatever compiles after the next edit differs from nothing.
      if (!registeredKey) return;
      lookedAtRef.current = { snapshot, sources };
      setRunning({ scripts: "" });
    });
    return () => {
      cancelled = true;
      shutdownEditorUtilityHost(hostRef.current, objectsRef.current, startedRef.current);
      delays.stop();
      hostRef.current = null;
      objectsRef.current = new Map();
      startedRef.current = false;
      setRunning(null);
      setChanged(false);
    };
  }, [projectName, projectGuid, registeredKey, trustReady, trusted, restarts]);

  useEffect(() => {
    if (!changed || held) return;
    offerRestart(() => setRestarts((count) => count + 1));
    return () => offerRestart(null);
  }, [changed, held, offerRestart]);

  // Nothing restarts by itself: a tool may hold work its graph set up. Once editing pauses, tools whose code came out
  // different are offered a restart, and an edit taken back takes the offer back.
  // Compiling them takes a while in a large project, so an edit of a file they do not come from stops at a comparison.
  const runningRef = useRef(running);
  useLayoutEffect(() => {
    runningRef.current = running;
  });
  useEffect(() => {
    const lookedAt = lookedAtRef.current;
    if (held || !running || !lookedAt || lookingRef.current || !toolSourcesChanged(lookedAt.snapshot, latestRef.current.snapshot(), lookedAt.sources)) return;
    const timer = setTimeout(() => {
      lookingRef.current = true;
      const snapshot = latestRef.current.snapshot();
      const look = (sources: readonly string[] | null, scripts?: string) => {
        lookingRef.current = false;
        if (runningRef.current !== running) return;
        lookedAtRef.current = { snapshot, sources };
        // What cannot compile now is looked at again after the next change of its files.
        if (scripts !== undefined) setChanged(scripts !== running.scripts);
        setLooks((count) => count + 1);
      };
      void latestRef.current.compileScripts().then(
        ({ scripts, sources }) => look(sources, editorUtilityScriptsKey(scripts)),
        () => look(lookedAt.sources),
      );
    }, CHANGE_CHECK_DELAY_MS);
    return () => clearTimeout(timer);
  }, [running, editRevision, looks, held]);

  useEffect(() => {
    const onLifecycle = (event: Event) => {
      const detail = (event as CustomEvent<{ event?: string }>).detail;
      const name = detail?.event;
      const host = hostRef.current;
      if (!name || !host) return;
      fireEditorUtilityEvent(host, objectsRef.current, name);
      if (name === EDITOR_UTILITY_EVENTS.shutdown) {
        startedRef.current = false;
        stopDelaysRef.current();
      }
    };
    window.addEventListener(EDITOR_UTILITY_LIFECYCLE_EVENT, onLifecycle);
    return () => {
      window.removeEventListener(EDITOR_UTILITY_LIFECYCLE_EVENT, onLifecycle);
    };
  }, []);

  return null;
}
