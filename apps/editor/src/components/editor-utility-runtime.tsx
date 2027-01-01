import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { DocumentKind } from "@haptic/core";
import type { ScriptBundleEntry } from "@haptic/bridge";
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
import { toolSourcesChanged, toolSourceSnapshot, type ToolSourceAsset, type ToolSourceSnapshot } from "../lib/editor-tool-sources";
import {
  createEditorUtilityDelays,
  createEditorUtilityObjects,
  editorUtilitiesDiffer,
  editorUtilityFailure,
  editorUtilityKeptMessage,
  editorUtilityNotStartedMessage,
  EDITOR_UTILITY_EVENTS,
  EDITOR_UTILITY_LIFECYCLE_EVENT,
  editorUtilityBootEvents,
  fireEditorUtilityEvent,
  shutdownEditorUtilityHost,
} from "../lib/editor-utility-scripts";
import type { EditorUtilityCompile } from "../services/play-content-service";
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

/** Editor tools that run together in one ScriptHost. */
interface ToolSession {
  host: ScriptHost;
  /** The objects the host's events run on (`createEditorUtilityObjects`), by class id. */
  objects: Map<string, EngineObject>;
  /** What the host loaded. */
  scripts: readonly ScriptBundleEntry[];
  delays: ReturnType<typeof createEditorUtilityDelays>;
  started: boolean;
  /** Once over, the host reads and edits the project's data no more. */
  over: boolean;
}

/** In-process ScriptHosts for registered EditorUtilityObject classes: one, and after a Restart Tools one more for tools it left running. */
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
    snapshot: () => toolSourceSnapshot(getOpenDocuments(), assetRegistry?.list() ?? NO_ASSETS),
  };
  const latestRef = useRef(latest);
  useLayoutEffect(() => {
    latestRef.current = latest;
  });
  const sessionsRef = useRef<ToolSession[]>([]);
  /**
   * The listed tools once started, with the classes that did not compile then: tools that could not start or were left as
   * they were, parents and libraries. Null while none are.
   */
  const [running, setRunning] = useState<{ registered: readonly string[]; failed: ReadonlySet<string> } | null>(null);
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
  const heldRef = useRef(held);
  /** Restarts the tools with the code as it is now; whether it did. Null while none can run. */
  const restartRef = useRef<(() => Promise<boolean>) | null>(null);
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
    const registered = [...new Set(registeredKey.split("|"))].filter(Boolean);

    /** A host with `scripts` loaded and an object for each of `classIds`. Nothing runs yet. */
    const load = async (scripts: readonly ScriptBundleEntry[], classIds: readonly string[]): Promise<ToolSession | null> => {
      const classes = new ClassRegistry();
      const delays = createEditorUtilityDelays();
      const active = () => !cancelled && !session.over;
      const host = new ScriptHost({
        ...editorHostServices((line) => latestRef.current.appendLog(line), classes, delays.delay),
        data: createEditorDataReader(() => latestRef.current.documents, active),
        editorData: createEditorDataAuthoringApi(() => latestRef.current.documents, active),
        getAssetCatalog: createRegistryCatalogSource(() => latestRef.current.documents.assetRegistry),
        getProjectName: () => latestRef.current.metadata?.name ?? "",
        getProjectVersion: () => latestRef.current.metadata?.version ?? "",
        getBuildNumber: () => latestRef.current.buildNumber,
        environment: { ...deviceEnvironment(), inEditor: true, developmentBuild: true },
        copyToClipboard: (text) => applyClipboardWrite({ text }),
        openUrl: (url) => applyOpenUrl({ url }),
      });
      const session: ToolSession = { host, objects: new Map(), scripts, delays, started: false, over: false };
      for (const script of scripts) {
        // A replaced or unmounted host loads nothing further.
        if (cancelled) return null;
        await host.load(script);
      }
      if (cancelled) return null;
      session.objects = createEditorUtilityObjects(classes, scripts, classIds);
      return session;
    };
    const boot = (session: ToolSession) => {
      sessionsRef.current = [...sessionsRef.current, session];
      const hasOpenScene = latestRef.current.getOpenDocuments().some((doc) => doc.ref.kind === "scene");
      for (const event of editorUtilityBootEvents(hasOpenScene)) fireEditorUtilityEvent(session.host, session.objects, event);
      session.started = true;
    };
    /** Shuts down the session's tools but those in `kept`, which run on in it. */
    const end = (session: ToolSession, kept: ReadonlySet<string>) => {
      const ending = new Map([...session.objects].filter(([classId]) => !kept.has(classId)));
      shutdownEditorUtilityHost(session.host, ending, session.started);
      for (const [classId, self] of ending) {
        session.objects.delete(classId);
        session.delays.stop(self);
      }
      if (session.objects.size > 0) {
        for (const self of ending.values()) session.host.releaseObject(self);
        return;
      }
      session.over = true;
      session.delays.stop();
      sessionsRef.current = sessionsRef.current.filter((entry) => entry !== session);
    };
    /** Names the registered tools that do not run now, and why. `kept` ones run on as they were. */
    const report = (failures: ReadonlyMap<string, string>, kept: ReadonlySet<string>) => {
      const say = latestRef.current.appendLog;
      for (const classId of registered) {
        if (engineParentOf(classId) !== undefined) continue;
        if (kept.has(classId)) say(editorUtilityKeptMessage(classId));
        else if (!sessionsRef.current.some((session) => session.objects.has(classId))) say(editorUtilityNotStartedMessage(classId));
      }
      for (const [classId, reason] of failures) say(`${classId} does not compile: ${reason}`);
    };
    const settled = (snapshot: ToolSourceSnapshot, sources: readonly string[] | null, scripts: readonly ScriptBundleEntry[], failures: ReadonlyMap<string, string>) => {
      if (registeredKey) {
        lookedAtRef.current = { snapshot, sources };
        setRunning({ registered, failed: new Set([...failures.keys(), ...registered.filter((classId) => editorUtilityFailure(classId, scripts, failures) !== null)]) });
      }
      setChanged(false);
    };

    // An edit made while these compile is a change to what then runs.
    const snapshot = latestRef.current.snapshot();
    let sources: readonly string[] | null = null;
    void latestRef.current.compileScripts({ check: true }).then(async (compiled) => {
      sources = compiled.sources;
      const { scripts, failures } = compiled;
      const session = await load(scripts, registered.filter((classId) => !editorUtilityFailure(classId, scripts, failures)));
      if (!session) return;
      boot(session);
      report(failures, new Set());
      settled(snapshot, sources, scripts, failures);
    }).catch((error: unknown) => {
      if (cancelled) return;
      latestRef.current.appendLog(`Editor utility scripts could not start: ${error instanceof Error ? error.message : String(error)}`);
      // Whatever compiles after the next edit differs from nothing.
      settled(snapshot, sources, [], new Map());
    });

    // The new code is compiled and loaded before any tool is shut down: one that cannot start leaves what runs alone.
    const restartTools = async () => {
      const snapshot = latestRef.current.snapshot();
      const { scripts, sources, failures } = await latestRef.current.compileScripts({ check: true });
      if (cancelled || heldRef.current) return false;
      const fails = (classId: string) => editorUtilityFailure(classId, scripts, failures) !== null;
      const running = sessionsRef.current;
      const kept = new Set(running.flatMap((session) => [...session.objects.keys()]).filter(fails));
      const compiled = new Set(scripts.map((script) => script.classId));
      const starting = registered.filter((classId) => compiled.has(classId) && !fails(classId));
      // A library that does not compile now stays as it was for the tools that call it.
      const before = new Map(running.flatMap((session) => session.scripts).filter((script) => failures.has(script.classId)).map((script) => [script.classId, script]));
      const session = starting.length > 0 ? await load([...scripts.filter((script) => !before.has(script.classId)), ...before.values()], starting) : null;
      if (cancelled || heldRef.current) return false;
      for (const old of running) end(old, kept);
      if (session) boot(session);
      report(failures, kept);
      settled(snapshot, sources, scripts, failures);
      return true;
    };
    // One at a time: a second press would start each tool beside the one the first starts.
    let restarting = false;
    restartRef.current = async () => {
      if (restarting) return false;
      restarting = true;
      try { return await restartTools(); } finally { restarting = false; }
    };
    return () => {
      cancelled = true;
      for (const session of sessionsRef.current) end(session, new Set());
      restartRef.current = null;
      setRunning(null);
      setChanged(false);
    };
  }, [projectName, projectGuid, registeredKey, trustReady, trusted]);

  useEffect(() => {
    if (!changed || held) return;
    offerRestart(async () => {
      try { return await restartRef.current?.() ?? false; }
      catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        latestRef.current.appendLog(`Editor tools were not restarted and run on as they were: ${reason}`);
        throw error;
      }
    });
    return () => offerRestart(null);
  }, [changed, held, offerRestart]);

  // Nothing restarts by itself: a tool may hold work its graph set up. Once editing pauses, tools whose code came out
  // different are offered a restart, and an edit taken back takes the offer back.
  // Compiling them takes a while in a large project, so an edit of a file they do not come from stops at a comparison.
  const runningRef = useRef(running);
  useLayoutEffect(() => {
    runningRef.current = running;
    heldRef.current = held;
  });
  useEffect(() => {
    const lookedAt = lookedAtRef.current;
    if (held || !running || !lookedAt || lookingRef.current || !toolSourcesChanged(lookedAt.snapshot, latestRef.current.snapshot(), lookedAt.sources)) return;
    const timer = setTimeout(() => {
      lookingRef.current = true;
      const snapshot = latestRef.current.snapshot();
      const look = (sources: readonly string[] | null, compiled?: EditorUtilityCompile) => {
        lookingRef.current = false;
        // Tools restarted meanwhile were looked at then; an edit since is still to look at.
        if (runningRef.current !== running) return setLooks((count) => count + 1);
        lookedAtRef.current = { snapshot, sources };
        // What cannot compile now is looked at again after the next change of its files.
        if (compiled) setChanged(editorUtilitiesDiffer({
          ...running, ...compiled,
          running: (classId) => sessionsRef.current.find((session) => session.objects.has(classId))?.scripts ?? null,
        }));
        setLooks((count) => count + 1);
      };
      // A graph's repair can leave its code as it was, so while a class waits for one its errors are looked at too.
      void latestRef.current.compileScripts({ check: running.failed.size > 0 }).then(
        (compiled) => look(compiled.sources, compiled),
        () => look(lookedAt.sources),
      );
    }, CHANGE_CHECK_DELAY_MS);
    return () => clearTimeout(timer);
  }, [running, editRevision, looks, held]);

  useEffect(() => {
    const onLifecycle = (event: Event) => {
      const detail = (event as CustomEvent<{ event?: string }>).detail;
      const name = detail?.event;
      if (!name) return;
      for (const session of sessionsRef.current) {
        fireEditorUtilityEvent(session.host, session.objects, name);
        if (name !== EDITOR_UTILITY_EVENTS.shutdown) continue;
        session.started = false;
        session.delays.stop();
      }
    };
    window.addEventListener(EDITOR_UTILITY_LIFECYCLE_EVENT, onLifecycle);
    return () => {
      window.removeEventListener(EDITOR_UTILITY_LIFECYCLE_EVENT, onLifecycle);
    };
  }, []);

  return null;
}
