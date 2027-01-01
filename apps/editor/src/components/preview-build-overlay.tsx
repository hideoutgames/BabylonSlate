import { useEffect, useMemo, useRef, useState } from "react";
import type {
  DebugBehaviourTree,
  ScriptBundleEntry,
} from "@haptic/bridge";
import {
  PREVIEW_CONSOLE_REQUEST_MESSAGE,
  PREVIEW_CONSOLE_RESULT_MESSAGE,
  PREVIEW_RESTARTING_MESSAGE,
  PREVIEW_CONSOLE_EVENT_MESSAGE,
  PREVIEW_CONSOLE_CATALOG_MESSAGE,
  PREVIEW_CONSOLE_CONTEXT_MESSAGE,
} from "@haptic/exporter";
import {
  createUserCommand,
  createCommandRegistry,
  type ConsoleCompletionContext,
  type TracePayload,
} from "@haptic/debugger";
import {
  isExpectedPreviewMessage,
  PREVIEW_FRAME_ALLOW,
  previewFrameSandbox,
  previewTargetFromSrc,
} from "../lib/preview-build-handoff";
import { DebugConsole } from "./debug-console";
import { useDebugConsoleLogs, useShownDebugConsoleLogs } from "../lib/use-debug-console-logs";
import { DebugBehaviourTreeDialog } from "./debug-behaviour-tree-dialog";
import { PlayToolbar } from "./play-overlay-chrome";
import {
  Alert,
  AlertDescription,
  AlertTitle,
} from "@haptic/ui/components/alert";
import { SelectableText } from "@haptic/editor-kit";
import { useDiagnosticResultsStore } from "../context/diagnostic-results-context";
import { useAppSettings } from "../context/app-settings-context";
import { profileDefaultsFromSettings } from "../lib/play-debugger-defaults";
import { usePlayTools } from "../lib/play-tools";
import { usePlayToolPanel } from "../lib/use-play-tool-panel";
import { PROFILER_CONSOLE_COMMANDS, runProfilerConsoleCommand, withProfilerHelp } from "../lib/profiler-console";
import { createPreviewDiagnostics } from "../services/preview-diagnostics";
import { formatRuntimeLogLine } from "../lib/output-log-line";
import { recordErrorScreen } from "../lib/page-error-trail";

function sameNames(next: readonly string[] | undefined, previous: readonly string[] | undefined): boolean {
  if (next === previous) return true;
  if (!next || !previous || next.length !== previous.length) return false;
  return next.every((name, index) => name === previous[index]);
}

export type PreviewBuildOverlayProps = {
  src: string;
  /** What the Behaviour Tree Debugger calls a custom task, decorator or service, as the tree's editor does. */
  treeClassTitle?: (classId: string) => string;
  iframeRef: React.RefObject<HTMLIFrameElement | null>;
  onClose: () => void;
  /** Called after this iframe presentation has unmounted. */
  onDetached?: () => void;
  /** A trace recording ended. */
  onTrace?: (trace: TracePayload) => void;
  /** The session's last trace, once it ends. */
  onLastTrace?: (trace: TracePayload) => void;
  /** Receives each runtime log (Log nodes included) as an Output Log line. */
  onOutputLog?: (line: string) => void;
  /** The shared session owner invokes this before closing or replacing Preview. */
  registerBeforeStop?: (finalize: () => Promise<void>) => () => void;
  /** Boot failure reported by the player, so the black canvas is explained. */
  error?: string | null;
};

export function PreviewBuildOverlay({
  src,
  treeClassTitle,
  iframeRef,
  onClose,
  onDetached,
  onTrace,
  onLastTrace,
  onOutputLog,
  registerBeforeStop,
  error = null,
}: PreviewBuildOverlayProps) {
  const onDetachedRef = useRef(onDetached);
  onDetachedRef.current = onDetached;
  useEffect(() => () => { onDetachedRef.current?.(); }, []);
  useEffect(() => { if (error) recordErrorScreen("Preview Build Failed to Start", error); }, [error]);
  const onTraceRef = useRef(onTrace);
  onTraceRef.current = onTrace;
  const onOutputLogRef = useRef(onOutputLog);
  onOutputLogRef.current = onOutputLog;
  const diagnosticResults = useDiagnosticResultsStore();
  const { tools } = usePlayTools();
  // A player that failed to start cannot be recorded; its console still shows what it logged.
  const { tool, toggle: toggleTools, close: closeTool } = usePlayToolPanel({
    inspector: false,
    profiler: diagnosticResults !== null && !error,
    diagnostics: diagnosticResults,
    gameView: iframeRef,
  });
  const consoleOpen = tool === "console";
  // The player starts with Stats hidden; console commands report changes back.
  const [statsOpen, setStatsOpen] = useState(false);
  const logFeed = useDebugConsoleLogs();
  const pushLog = logFeed.push;
  const logs = useShownDebugConsoleLogs(logFeed, consoleOpen);
  const [trees, setTrees] = useState<readonly DebugBehaviourTree[]>([]);
  const [treeOpen, setTreeOpen] = useState(false);
  const [userCommands, setUserCommands] = useState<
    NonNullable<ScriptBundleEntry["command"]>[]
  >([]);
  const [context, setContext] = useState<ConsoleCompletionContext>({});
  const sequence = useRef(0);
  const lastTrace = useRef<TracePayload | null>(null);
  const ready = useRef(false);
  /** Restarts of the game so far: each has a page of its own, which the tools below talk to. */
  const [restarts, setRestarts] = useState(0);
  /** The game restarts and its new page does not listen yet: what is sent to it now would be lost. */
  const [restarting, setRestarting] = useState(false);
  const restartingRef = useRef(false);
  /** What a restart cut, for the Profiler to say once it has a session with the new page. */
  const lostRef = useRef<string | null>(null);
  const [stopping, setStopping] = useState(false);
  const stoppingRef = useRef(false);
  const diagnosticOwner = useRef<{
    adapter: ReturnType<typeof createPreviewDiagnostics>;
    release(): void;
    reportError(reason: string): void;
    publishTraceStarted(): void;
    publishTraceEnded(): void;
  } | null>(null);
  const finishRef = useRef<() => void | Promise<void>>(() => undefined);
  const beforeStopRef = useRef<() => Promise<void>>(async () => undefined);
  const finalization = useRef<Promise<void> | null>(null);
  const closeRequested = useRef(false);
  const pending = useRef(
    new Map<
      number,
      {
        resolve: (value: { success: boolean; output: string }) => void;
        timer?: ReturnType<typeof setTimeout>;
      }
    >(),
  );
  /** Commands given while the game restarts, sent once its new page listens. */
  const held = useRef<Array<{ id: number; deliver: () => void }>>([]);
  useEffect(() => {
    if (!error || !restartingRef.current) return;
    // No page comes that could take what is held.
    restartingRef.current = false;
    setRestarting(false);
    setStatsOpen(false);
    for (const { id } of held.current.splice(0)) {
      pending.current.get(id)?.resolve({ success: false, output: `The game did not start again: ${error}` });
      pending.current.delete(id);
    }
  }, [error]);
  const origin = previewTargetFromSrc(src, window.location.href).origin;
  const commands = useMemo(() => {
    const registry = createCommandRegistry({ includeDebug: true });
    for (const command of PROFILER_CONSOLE_COMMANDS) registry.register(command);
    for (const entry of userCommands)
      registry.register(
        createUserCommand({
          ...entry,
          run: () => ({ success: true, output: "" }),
        }),
      );
    return registry.list();
  }, [userCommands]);
  const completionContext = useMemo(
    () => ({
      ...context,
      commands: commands.map((command) => command.name),
    }),
    [commands, context],
  );
  const execute = (line: string, timeoutMs = 10000) =>
    new Promise<{ success: boolean; output: string }>((resolve) => {
      const requestId = ++sequence.current;
      const deliver = () => {
        const frame = iframeRef.current?.contentWindow;
        if (!frame) {
          pending.current.delete(requestId);
          resolve({ success: false, output: "Player is unavailable" });
          return;
        }
        const timer = setTimeout(() => {
          pending.current.delete(requestId);
          resolve({
            success: false,
            output: "Player did not respond to the command",
          });
        }, timeoutMs);
        pending.current.set(requestId, { resolve, timer });
        frame.postMessage(
          { type: PREVIEW_CONSOLE_REQUEST_MESSAGE, requestId, line },
          origin,
        );
      };
      if (!restartingRef.current) {
        deliver();
        return;
      }
      pending.current.set(requestId, { resolve });
      held.current.push({ id: requestId, deliver });
    });
  const recorderCommandRef = useRef<(line: string) => Promise<void>>(async () => undefined);
  recorderCommandRef.current = async (line) => {
    const result = await execute(line);
    if (!result.success) throw new Error(result.output);
  };
  // Profiler commands run here, where the Profiler records; every other line goes to the player.
  const { settings: appSettings } = useAppSettings();
  const runConsoleLine = async (line: string) =>
    await runProfilerConsoleCommand(line, diagnosticResults, () => profileDefaultsFromSettings(appSettings.debuggerDefaults))
      ?? withProfilerHelp(line, await execute(line));
  const finalize = (): Promise<void> => {
    if (finalization.current) return finalization.current;
    stoppingRef.current = true;
    setStopping(true);
    held.current = [];
    finalization.current = (async () => {
      const owner = diagnosticOwner.current;
      if (owner) {
        try { await owner.adapter.finish(); }
        catch (failure) {
          const reason = failure instanceof Error ? failure.message : String(failure);
          pushLog("error", reason);
          owner.reportError(reason);
        } finally { owner.release(); }
      }
      try {
        if (ready.current && !error) await execute("snapshot stop", 2000);
        if (lastTrace.current) onLastTrace?.(lastTrace.current);
      } catch (failure) { pushLog("error", failure instanceof Error ? failure.message : String(failure)); }
    })();
    return finalization.current;
  };
  const finish = async () => {
    if (closeRequested.current) return;
    closeRequested.current = true;
    await finalize().finally(onClose);
  };
  finishRef.current = finish;
  beforeStopRef.current = finalize;
  useEffect(() => registerBeforeStop?.(() => beforeStopRef.current()), [registerBeforeStop]);
  useEffect(() => {
    if (!diagnosticResults) return;
    const adapter = createPreviewDiagnostics({
      source: () => iframeRef.current?.contentWindow,
      origin,
      onProfile: (profile) => { lease.publishProfile(profile); },
      onError: (reason) => { pushLog("error", reason); lease.publishError(reason); },
    });
    const lease = diagnosticResults.bindSession({
      mode: "preview",
      async startProfile(settings) {
        if (stoppingRef.current) throw new Error("Preview Build is stopping.");
        if (restartingRef.current) throw new Error("The game is starting again. Record once it runs.");
        const result = await adapter.startProfile(settings);
        if (!result.success) throw new Error(result.reason ?? "Preview recording could not start.");
      },
      async stopProfile() {
        const result = await adapter.stopProfile();
        if (!result.success) throw new Error(result.reason ?? "Preview recording could not stop.");
        return adapter.lastProfile;
      },
      captureFrame() {
        if (stoppingRef.current) return Promise.reject(new Error("Preview Build is stopping."));
        if (restartingRef.current) return Promise.reject(new Error("The game is starting again. Capture once it runs."));
        return adapter.captureFrame();
      },
      startTrace: () => recorderCommandRef.current("snapshot start"),
      stopTrace: () => recorderCommandRef.current("snapshot stop"),
    });
    const owner = {
      adapter, release: lease.release, reportError: lease.publishError,
      publishTraceStarted: lease.publishTraceStarted, publishTraceEnded: lease.publishTraceEnded,
    };
    diagnosticOwner.current = owner;
    if (lostRef.current) lease.publishError(lostRef.current);
    lostRef.current = null;
    return () => {
      if (diagnosticOwner.current === owner) diagnosticOwner.current = null;
      adapter.dispose();
      lease.release();
    };
  }, [diagnosticResults, iframeRef, origin, src, restarts, pushLog]);
  // The console and the tree debugger take the player's input; the Profiler floats over the game and leaves it.
  useEffect(() => {
    // A page whose game did not start has no input to take.
    if (stoppingRef.current || restarting || (error && restarts > 0)) return;
    const owner = diagnosticOwner.current;
    if (!owner) return;
    void owner.adapter.setInputSuppressed(consoleOpen || treeOpen).then(result => {
      if (!result.success && !stoppingRef.current) owner.reportError(result.reason ?? "Preview input ownership failed.");
    });
  }, [consoleOpen, treeOpen, src, restarts, restarting, error]);
  useEffect(() => {
    const requests = pending.current;
    const receive = (event: MessageEvent) => {
      if (
        !isExpectedPreviewMessage(
          event,
          iframeRef.current?.contentWindow,
          origin,
        )
      )
        return;
      const data = event.data;
      if (data?.type === PREVIEW_RESTARTING_MESSAGE) {
        for (const request of requests.values()) {
          clearTimeout(request.timer);
          request.resolve({ success: false, output: "The game started again before it answered." });
        }
        requests.clear();
        // What was recorded is in the page that is gone.
        const { active, tracing } = diagnosticResults?.getSnapshot() ?? { active: null, tracing: null };
        const cut = active === "frame" ? "frame capture" : active ? "recording" : tracing ? "trace" : null;
        lostRef.current = cut && `The game started again, so the ${cut} was lost. Record again once it runs.`;
        if (lostRef.current) pushLog("warning", lostRef.current);
        // As a new page starts: nothing recorded, Stats hidden, no tree shown.
        ready.current = false;
        restartingRef.current = true;
        setRestarting(true);
        setRestarts((count) => count + 1);
        setStatsOpen(false);
        setTreeOpen(false);
        setTrees([]);
        return;
      }
      if (data?.type === PREVIEW_CONSOLE_RESULT_MESSAGE) {
        const request = requests.get(data.requestId);
        if (!request) return;
        clearTimeout(request.timer);
        requests.delete(data.requestId);
        request.resolve({
          success: data.success === true,
          output: String(data.output ?? ""),
        });
      }
      if (data?.type === PREVIEW_CONSOLE_CATALOG_MESSAGE) {
        if (data.commands !== undefined) {
          ready.current = true;
          restartingRef.current = false;
          setRestarting(false);
          for (const { deliver } of held.current.splice(0)) deliver();
          setUserCommands(data.commands);
        }
        // The open console polls this catalog; an unchanged list keeps the previous state.
        setContext((previous) => {
          const scenes = data.scenes ?? previous.scenes;
          const actors = data.actors ?? previous.actors;
          return sameNames(scenes, previous.scenes) && sameNames(actors, previous.actors)
            ? previous
            : { scenes, actors };
        });
      }
      if (data?.type !== PREVIEW_CONSOLE_EVENT_MESSAGE) return;
      const command = data.command;
      if (
        ["log", "print", "diagnostic"].includes(command?.type) &&
        !command.logged &&
        typeof command.message === "string"
      ) {
        pushLog(
          command.type === "print" ? "print" : (command.severity ?? "log"),
          command.message,
        );
      }
      if (command?.type === "log" && typeof command.message === "string") {
        onOutputLogRef.current?.(formatRuntimeLogLine({
          category: typeof command.category === "string" ? command.category : "",
          severity: command.severity ?? "log",
          message: command.message,
        }));
      }
      // The player ran `quit`; end Preview Build as its Stop button does.
      if (command?.type === "sessionEnded") void finishRef.current();
      if (command?.type === "setBehaviourTreeDebug") {
        setTreeOpen(command.enabled === true);
        if (command.enabled) closeTool("console");
      }
      if (command?.type === "behaviourTreeSnapshot") setTrees(command.trees);
      if (command?.type === "setShowFps") setStatsOpen(command.enabled === true);
      if (command?.type === "setStat" && command.enabled === true) setStatsOpen(true);
      if (command?.type === "traceStarted") diagnosticOwner.current?.publishTraceStarted();
      if (command?.type === "trace") {
        const trace = command.payload as TracePayload;
        lastTrace.current = trace;
        diagnosticOwner.current?.publishTraceEnded();
        onTraceRef.current?.(trace);
      }
    };
    window.addEventListener("message", receive);
    return () => {
      window.removeEventListener("message", receive);
      for (const request of requests.values()) {
        clearTimeout(request.timer);
        request.resolve({ success: false, output: "Play session stopped" });
      }
      requests.clear();
    };
  }, [closeTool, diagnosticResults, iframeRef, origin, pushLog]);
  useEffect(() => {
    if (!consoleOpen) return;
    const refresh = () =>
      iframeRef.current?.contentWindow?.postMessage(
        { type: PREVIEW_CONSOLE_CONTEXT_MESSAGE },
        origin,
      );
    refresh();
    const timer = setInterval(refresh, 500);
    return () => clearInterval(timer);
  }, [consoleOpen, iframeRef, origin]);
  return (
    <div
      className="fixed inset-0 z-50 bg-black"
      data-testid="preview-build-overlay"
    >
      <iframe
        ref={iframeRef}
        title="Preview Build"
        src={src}
        sandbox={previewFrameSandbox(origin !== window.location.origin)}
        allow={PREVIEW_FRAME_ALLOW}
        // The game asks for the keyboard as it starts, which a browser refuses to a frame nobody has pressed in or handed it to.
        onLoad={() => { if (tool === null) iframeRef.current?.focus({ preventScroll: true }); }}
        // The game declares no colour scheme: in a dark editor a frame that inherited one would start on a white backdrop.
        className="scheme-normal absolute inset-0 h-full w-full border-0 bg-black outline-none focus-visible:outline-none"
        data-testid="preview-build-iframe"
      />
      {error ? (
        <div
          className="safe-overlay-chrome absolute inset-x-0 top-16 z-20"
          style={{ "--safe-overlay-pad": "1rem" } as React.CSSProperties}
        >
          <Alert variant="destructive" data-testid="preview-build-error">
            <AlertTitle>Preview Build Failed to Start</AlertTitle>
            <AlertDescription>
              <SelectableText>{error}</SelectableText>
            </AlertDescription>
          </Alert>
        </div>
      ) : null}
      <div className="safe-overlay-chrome pointer-events-none absolute inset-x-0 top-0 z-10 flex items-start justify-end">
        <PlayToolbar
          aria-label="Preview Build Controls"
          testIdPrefix="preview-build"
          stopTestId="preview-build-close"
          tools={tools}
          tool={tool}
          onToolsToggle={toggleTools}
          toolsDisabled={stopping}
          statsOpen={statsOpen}
          statsDisabled={stopping || !!error}
          onStatsToggle={() => {
            const next = !statsOpen;
            setStatsOpen(next);
            void execute(`showfps ${next ? "on" : "off"}`);
          }}
          stopDisabled={stopping}
          onStop={() => void finish()}
        />
      </div>
      <DebugConsole
        open={consoleOpen}
        onOpenChange={(open) => { if (!open) closeTool("console"); }}
        commands={commands}
        completionContext={completionContext}
        logs={logs}
        onExecute={runConsoleLine}
      />
      <DebugBehaviourTreeDialog
        open={treeOpen}
        onOpenChange={(open) => {
          setTreeOpen(open);
          if (!open) void execute("behaviourtreedebug off");
        }}
        trees={trees}
        classTitle={treeClassTitle}
      />
    </div>
  );
}
