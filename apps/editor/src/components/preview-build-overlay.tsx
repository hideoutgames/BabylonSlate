import { ActivityIcon, CameraIcon, SquareIcon } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type {
  DebugBehaviourTree,
  ScriptBundleEntry,
} from "@haptic/bridge";
import {
  PREVIEW_CONSOLE_REQUEST_MESSAGE,
  PREVIEW_CONSOLE_RESULT_MESSAGE,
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
import { Separator } from "@haptic/ui/components/separator";
import { PlayChromeTool, ProfilerRecordingChip } from "./play-overlay-chrome";
import {
  Alert,
  AlertDescription,
  AlertTitle,
} from "@haptic/ui/components/alert";
import { SelectableText, TablerGaugeIcon, TablerTerminalIcon } from "@haptic/editor-kit";
import { useDiagnosticResultsStore } from "../context/diagnostic-results-context";
import { useAppSettings } from "../context/app-settings-context";
import { profileDefaultsFromSettings } from "../lib/play-debugger-defaults";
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
  iframeRef: React.RefObject<HTMLIFrameElement | null>;
  onClose: () => void;
  /** Called after this iframe presentation has unmounted. */
  onDetached?: () => void;
  onTrace?: (trace: TracePayload) => void;
  /** Receives each runtime log (Log nodes included) as an Output Log line. */
  onOutputLog?: (line: string) => void;
  /** The shared session owner invokes this before closing or replacing Preview. */
  registerBeforeStop?: (finalize: () => Promise<void>) => () => void;
  /** Boot failure reported by the player, so the black canvas is explained. */
  error?: string | null;
  /** Debug-menu overlay buttons, shared with Play. */
  showStats?: boolean;
  showConsole?: boolean;
  showProfiler?: boolean;
};

export function PreviewBuildOverlay({
  src,
  iframeRef,
  onClose,
  onDetached,
  onTrace,
  onOutputLog,
  registerBeforeStop,
  error = null,
  showStats = true,
  showConsole = true,
  showProfiler = false,
}: PreviewBuildOverlayProps) {
  const onDetachedRef = useRef(onDetached);
  onDetachedRef.current = onDetached;
  useEffect(() => () => { onDetachedRef.current?.(); }, []);
  useEffect(() => { if (error) recordErrorScreen("Preview Build Failed to Start", error); }, [error]);
  const onOutputLogRef = useRef(onOutputLog);
  onOutputLogRef.current = onOutputLog;
  const [consoleOpen, setConsoleOpen] = useState(false);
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
  const [stopping, setStopping] = useState(false);
  const stoppingRef = useRef(false);
  const diagnosticResults = useDiagnosticResultsStore();
  const diagnosticOwner = useRef<{ adapter: ReturnType<typeof createPreviewDiagnostics>; release(): void; reportError(reason: string): void } | null>(null);
  const finishRef = useRef<() => void | Promise<void>>(() => undefined);
  const beforeStopRef = useRef<() => Promise<void>>(async () => undefined);
  const finalization = useRef<Promise<void> | null>(null);
  const closeRequested = useRef(false);
  const pending = useRef(
    new Map<
      number,
      {
        resolve: (value: { success: boolean; output: string }) => void;
        timer: ReturnType<typeof setTimeout>;
      }
    >(),
  );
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
      const frame = iframeRef.current?.contentWindow;
      if (!frame) {
        resolve({ success: false, output: "Player is unavailable" });
        return;
      }
      const requestId = ++sequence.current;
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
    });
  // Profiler commands run here, where the Profiler records; every other line goes to the player.
  const { settings: appSettings } = useAppSettings();
  const runConsoleLine = async (line: string) =>
    await runProfilerConsoleCommand(line, diagnosticResults, () => profileDefaultsFromSettings(appSettings.debuggerDefaults))
      ?? withProfilerHelp(line, await execute(line));
  const finalize = (): Promise<void> => {
    if (finalization.current) return finalization.current;
    stoppingRef.current = true;
    setStopping(true);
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
        if (lastTrace.current) onTrace?.(lastTrace.current);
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
        return adapter.captureFrame();
      },
      stopSession: () => finishRef.current(),
    });
    const owner = { adapter, release: lease.release, reportError: lease.publishError };
    diagnosticOwner.current = owner;
    return () => {
      if (diagnosticOwner.current === owner) diagnosticOwner.current = null;
      adapter.dispose();
      lease.release();
    };
  }, [diagnosticResults, iframeRef, origin, src, pushLog]);
  // The console and the tree debugger take the player's input; the Profiler floats over the game and leaves it.
  useEffect(() => {
    if (stoppingRef.current) return;
    const owner = diagnosticOwner.current;
    if (!owner) return;
    void owner.adapter.setInputSuppressed(consoleOpen || treeOpen).then(result => {
      if (!result.success && !stoppingRef.current) owner.reportError(result.reason ?? "Preview input ownership failed.");
    });
  }, [consoleOpen, treeOpen, src]);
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
        if (command.enabled) setConsoleOpen(false);
      }
      if (command?.type === "behaviourTreeSnapshot") setTrees(command.trees);
      if (command?.type === "setShowFps") setStatsOpen(command.enabled === true);
      if (command?.type === "setStat" && command.enabled === true) setStatsOpen(true);
      if (command?.type === "trace")
        lastTrace.current = command.payload as TracePayload;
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
  }, [iframeRef, origin, pushLog]);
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
      <div className="safe-overlay-chrome pointer-events-none absolute inset-x-0 top-0 z-10 flex flex-wrap items-start justify-end gap-2">
        <div className="pointer-events-auto empty:hidden"><ProfilerRecordingChip testId="preview-build-profiler-recording" /></div>
        <div className="toolbar-island toolbar-island-touch pointer-events-auto" role="toolbar" aria-label="Preview Build Controls">
          {showStats ? (
            <PlayChromeTool
              label="Stats"
              pressed={statsOpen}
              data-testid="preview-build-stats-toggle"
              disabled={stopping || !!error}
              onClick={() => {
                const next = !statsOpen;
                setStatsOpen(next);
                void execute(`showfps ${next ? "on" : "off"}`);
              }}
            >
              <ActivityIcon />
            </PlayChromeTool>
          ) : null}
          {showConsole ? (
            <PlayChromeTool label="Console" data-testid="preview-build-console-open" disabled={stopping} onClick={() => setConsoleOpen(true)}>
              <TablerTerminalIcon />
            </PlayChromeTool>
          ) : null}
          {showProfiler && diagnosticResults ? <>
            {showStats || showConsole ? <Separator orientation="vertical" /> : null}
            <PlayChromeTool label="Profiler" data-testid="preview-build-profiler-open" disabled={stopping || !!error} onClick={() => diagnosticResults.open("summary")}>
              <TablerGaugeIcon />
            </PlayChromeTool>
            <PlayChromeTool label="Capture Frame" data-testid="preview-build-capture-frame" disabled={stopping || !!error} onClick={() => void diagnosticResults.captureFrame()}>
              <CameraIcon />
            </PlayChromeTool>
          </> : null}
          {showStats || showConsole || (showProfiler && diagnosticResults) ? <Separator orientation="vertical" /> : null}
          <PlayChromeTool label="Stop" data-testid="preview-build-close" className="play-stop" disabled={stopping} onClick={finish}>
            <SquareIcon fill="currentColor" />
          </PlayChromeTool>
        </div>
      </div>
      <DebugConsole
        open={consoleOpen}
        onOpenChange={setConsoleOpen}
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
      />
    </div>
  );
}
