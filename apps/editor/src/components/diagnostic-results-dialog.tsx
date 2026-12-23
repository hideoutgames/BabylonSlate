import { useRef, useState, useSyncExternalStore } from "react";
import { parsePerformanceProfile, serializePerformanceProfile } from "@haptic/debugger";
import { parseRenderFrameReport, serializeRenderFrameReport } from "@haptic/render";
import { PanelFrame, SelectableText } from "@haptic/editor-kit";
import { Button } from "@haptic/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@haptic/ui/components/dropdown-menu";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "@haptic/ui/components/empty";
import { Progress } from "@haptic/ui/components/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@haptic/ui/components/select";
import { ToggleGroup, ToggleGroupItem } from "@haptic/ui/components/toggle-group";
import { CameraIcon, CircleIcon, CopyIcon, DownloadIcon, EllipsisIcon, FolderOpenIcon, GitCompareArrowsIcon, SquareIcon } from "lucide-react";
import { saveFile } from "@haptic/vfs";
import { useAppSettings } from "../context/app-settings-context";
import { savedFileNotice } from "../lib/file-export";
import { profileDefaultsFromSettings } from "../lib/play-debugger-defaults";
import { playTools, usePlayTools } from "../lib/play-tools";
import { useRecordingElapsed } from "../lib/use-recording-elapsed";
import { useMediaQuery } from "../shell/use-platform-layout";
import { DiagnosticResultsStore, type DiagnosticHistoryEntry, type DiagnosticResult, type DiagnosticView } from "../services/diagnostic-results-store";
import { FrameReportView } from "./frame-report-view";
import { PerformanceScripts } from "./performance-scripts";
import { PerformanceSummary } from "./performance-summary";
import { PerformanceTimeline } from "./performance-timeline";
import { RecordingClock } from "./recording-clock";
import { PlayToolPanel } from "./play-tool-panel";
import { TraceList } from "./trace-list";

const VIEWS: ReadonlyArray<readonly [view: DiagnosticView, label: string]> = [
  ["summary", "Summary"], ["timeline", "Timeline"], ["scripts", "Scripts"], ["frame", "Frame"], ["traces", "Traces"],
];
const MAX_IMPORT_BYTES = 128 * 1024 * 1024;

function serializeResult(result: DiagnosticResult) {
  return result.kind === "profile" ? serializePerformanceProfile(result.profile) : serializeRenderFrameReport(result.report);
}

/** A saved recording or frame report, or null when the file is neither in a version this build reads. */
function parseResult(value: unknown): DiagnosticResult | null {
  const profile = parsePerformanceProfile(value);
  if (profile) return { kind: "profile", profile };
  const report = parseRenderFrameReport(value);
  return report ? { kind: "frame", report } : null;
}

/** What the shown result holds, and why a recording ended if not by its time or its Stop. */
function resultText(result: DiagnosticResult): string {
  if (result.kind === "frame") {
    const { frame, complete, droppedRecords } = result.report;
    return [`Frame ${frame.renderFrameId}`, `Tick ${frame.tickId}`, complete ? null : "incomplete", droppedRecords ? `${droppedRecords} records dropped` : null].filter(Boolean).join(", ");
  }
  const { profile } = result;
  const ended = profile.stopReason === "budget" ? "its data budget was full" : profile.stopReason === "session-ended" ? "the game stopped" : profile.stopReason === "error" ? "stopped by an error" : null;
  return [`${(profile.durationMs / 1000).toFixed(1)} s`, `${profile.frames.count} frames`, `${profile.ticks.count} ticks`, ended].filter(Boolean).join(", ");
}

/** The kept results of the shown kind: a picker once there are several. */
function ResultPicker<T>({ entries, value, label, onShow }: { entries: readonly DiagnosticHistoryEntry<T>[]; value: T; label: string; onShow: (id: number) => void }) {
  if (entries.length < 2) return null;
  const shown = entries.find((entry) => entry.value === value);
  return <Select value={shown ? String(shown.id) : null} items={entries.map((entry) => ({ value: String(entry.id), label: entry.name }))}
    onValueChange={(next) => { if (next) onShow(Number(next)); }}>
    <SelectTrigger size="sm" aria-label={label} className="w-48 max-w-full"><SelectValue /></SelectTrigger>
    <SelectContent>{entries.map((entry) => <SelectItem key={entry.id} value={String(entry.id)}>{entry.label}</SelectItem>)}</SelectContent>
  </Select>;
}

/** While a performance recording runs. */
function RecordingView({ recording }: { recording: { startedAt: number; durationMs: number } }) {
  const elapsed = useRecordingElapsed(recording);
  return <Empty className="h-full" data-testid="profiler-recording">
    <EmptyHeader>
      <EmptyTitle>Recording <RecordingClock elapsed={elapsed} durationMs={recording.durationMs} /></EmptyTitle>
      <EmptyDescription>Play the part of the game you want to measure. You can close this panel.</EmptyDescription>
    </EmptyHeader>
    <EmptyContent>
      <Progress value={elapsed} max={recording.durationMs} aria-label="Recorded Time" className="w-56" />
    </EmptyContent>
  </Empty>;
}

/** What each view is for, while it has nothing to show. */
const EMPTY: Readonly<Record<"profile" | "frame", readonly [title: string, description: string]>> = {
  profile: ["No Recording", "Record while you play to see frame times, what each tick spent and what your scripts cost."],
  frame: ["No Frame Captured", "Capture one frame to see its render stages in the order they run."],
};

/**
 * The Profiler: records what frames, ticks and scripts cost, captures one frame's render stages, records traces of the
 * whole game state, and keeps the recent results. The editor mounts it, not a session, so results stay when the game
 * stops. One button records what the open view shows. It takes no focus from the game.
 */
export default function DiagnosticResultsDialog({ store }: { store: DiagnosticResultsStore }) {
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  const { settings } = useAppSettings();
  const { fullScreen } = usePlayTools();
  /** Room for taller charts, with more below them. */
  const roomy = useMediaQuery("(min-height: 700px)") && fullScreen;
  const input = useRef<HTMLInputElement>(null);
  const [message, setMessage] = useState<string | null>(null);
  /** The frame picked in the Summary, for the Timeline to open at. */
  const [frame, setFrame] = useState(0);
  const { view } = state;
  const recordable = state.mode === "play" || state.mode === "preview";
  const idle = !state.active && !state.busy && !state.tracing;
  // Summary, Timeline and Scripts show the recording; Frame shows the capture. Copy and Export follow the view.
  const shown: DiagnosticResult | null = view === "frame" ? state.frame ? { kind: "frame", report: state.frame } : null
    : view !== "traces" && state.profile ? { kind: "profile", profile: state.profile } : null;
  const recording = view !== "frame" && view !== "traces" && state.active === "profile" ? state.recording : null;
  const baselineEntry = state.profiles.find((entry) => entry.id === state.baselineId && entry.value !== state.profile) ?? null;
  const comparable = shown?.kind === "profile" ? state.profiles.filter((entry) => entry.value !== state.profile) : [];
  const selectView = (next: DiagnosticView) => {
    setFrame(0);
    setMessage(null);
    store.selectView(next);
  };
  const exported = async (copy: boolean) => {
    if (!shown) return;
    try {
      const text = serializeResult(shown);
      if (copy) { await navigator.clipboard.writeText(text); setMessage("Copied as JSON."); }
      else {
        // Called before any await: Safari shares only during the tap.
        const saved = await saveFile(shown.kind === "profile" ? "performance.babprofile.json" : "frame.babframe.json", new Blob([text], { type: "application/json" }));
        setMessage(savedFileNotice("Diagnostic JSON", saved));
      }
    } catch (error) { setMessage(error instanceof Error ? error.message : String(error)); }
  };
  const importFile = async (file: File) => {
    if (file.size > MAX_IMPORT_BYTES) { setMessage("This file exceeds the 128 MiB limit for saved results."); return; }
    try {
      const result = parseResult(JSON.parse(await file.text()));
      if (!result) throw new Error("This file is not a Performance recording or frame report this version can open.");
      store.importResult(result, file.name);
      setMessage(null);
    } catch (error) { setMessage(error instanceof Error ? error.message : String(error)); }
  };
  /** Over the whole screen the panel makes way for the game it records. The toolbar stops that, and what it recorded opens the panel again. */
  const recordGame = async (started: Promise<void>) => {
    await started;
    if (playTools.getSnapshot().fullScreen && !store.getSnapshot().error) store.close();
  };
  /** After a script's graph or a trace opened in the editor: the running game, or this panel over the whole screen, covers it. */
  const showEditor = (problem: string | null) => {
    if (problem || recordable) setMessage(problem ?? "Opened in the editor. Stop the game to see it.");
    else if (fullScreen) store.close();
  };
  const red = "fill-destructive text-destructive";
  const record = (variant: "default" | "ghost") => view === "frame"
    ? <Button size="sm" variant={variant} disabled={!idle} aria-label="Capture Frame" onClick={() => void store.captureFrame()}><CameraIcon data-icon="inline-start" />Capture</Button>
    : view === "traces"
      ? <Button size="sm" variant={variant} disabled={!idle} aria-label="Record Trace" onClick={() => void recordGame(store.startTrace())}><CircleIcon data-icon="inline-start" className={red} />Record</Button>
      : <Button size="sm" variant={variant} disabled={!idle} aria-label="Record Performance" onClick={() => void recordGame(store.startProfile(profileDefaultsFromSettings(settings.debuggerDefaults)))}>
        <CircleIcon data-icon="inline-start" className={red} />Record
      </Button>;
  const stop = state.active === "profile" || state.tracing
    ? <Button size="sm" variant="outline" disabled={state.busy} aria-label={state.tracing ? "Stop Trace" : "Stop Recording"} onClick={() => void (state.tracing ? store.stopTrace() : store.stopProfile())}>
      <SquareIcon data-icon="inline-start" className={red} />Stop
    </Button> : null;
  const empty = !shown && view !== "traces";
  const [emptyTitle, emptyText] = EMPTY[view === "frame" ? "frame" : "profile"];
  const notice = state.error ?? message;
  return <PlayToolPanel
    tool="profiler"
    open={state.open}
    onOpenChange={(open) => { if (!open) store.close(); }}
    initialFocus={false}
    data-testid="play-profiler"
    wrapStatus
    status={<>
      <ToggleGroup value={[view]} onValueChange={([next]) => { if (next) selectView(next as DiagnosticView); }} variant="outline" size="sm" spacing={0} aria-label="Profiler View">
        {VIEWS.map(([entry, label]) => <ToggleGroupItem key={entry} value={entry}>{label}</ToggleGroupItem>)}
      </ToggleGroup>
      {shown && !recording ? <>
        {shown.kind === "frame"
          ? <ResultPicker entries={state.frames} value={shown.report} label="Frame Capture" onShow={(id) => store.show(id)} />
          : <ResultPicker entries={state.profiles} value={shown.profile} label="Recording" onShow={(id) => store.show(id)} />}
        <span className="truncate tabular-nums @max-5xl/play-panel:hidden" data-testid="profiler-result"><SelectableText>{resultText(shown)}</SelectableText></span>
      </> : null}
    </>}
    actions={<>
      {stop ?? (recordable && !empty ? record("ghost") : null)}
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button size="icon-sm" variant="ghost" aria-label="Profiler Actions" title="Profiler Actions" />}><EllipsisIcon /></DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-max">
          {comparable.length ? <>
            <DropdownMenuSub>
              <DropdownMenuSubTrigger><GitCompareArrowsIcon />Compare With</DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="w-max">
                <DropdownMenuRadioGroup value={baselineEntry ? String(baselineEntry.id) : "none"} onValueChange={(value: string) => {
                  store.compareWith(value === "none" ? null : Number(value));
                  selectView("summary");
                }}>
                  <DropdownMenuRadioItem value="none">Nothing</DropdownMenuRadioItem>
                  {comparable.map((entry) => <DropdownMenuRadioItem key={entry.id} value={String(entry.id)}>{entry.label}</DropdownMenuRadioItem>)}
                </DropdownMenuRadioGroup>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
            <DropdownMenuSeparator />
          </> : null}
          <DropdownMenuItem disabled={!idle} onClick={() => input.current?.click()}><FolderOpenIcon />Open Saved Result…</DropdownMenuItem>
          <DropdownMenuItem disabled={!shown} onClick={() => void exported(true)}><CopyIcon />Copy as JSON</DropdownMenuItem>
          <DropdownMenuItem disabled={!shown} onClick={() => void exported(false)}><DownloadIcon />Export as JSON…</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>}
  >
    <input ref={input} type="file" accept=".json,application/json" className="hidden" aria-label="Open saved result" onChange={(event) => {
      const file = event.currentTarget.files?.[0];
      event.currentTarget.value = "";
      if (file) void importFile(file);
    }} />
    <PanelFrame className="flex-1 border-t border-border bg-transparent" data-testid="session-diagnostic-results">
      {view === "traces" ? <TraceList library={store.traces} saved={state.tracesSaved} tracing={state.tracing} onOpened={() => showEditor(null)} />
        : recording ? <RecordingView recording={recording} />
          : state.active === "frame" && view === "frame" ? <Empty className="h-full"><EmptyHeader><EmptyTitle>Capturing</EmptyTitle><EmptyDescription>Waiting for the game's next frame.</EmptyDescription></EmptyHeader></Empty>
            : shown?.kind === "frame" ? <FrameReportView key={state.frames.find((entry) => entry.value === shown.report)?.id} report={shown.report} />
              : shown?.kind === "profile" ? view === "summary"
                ? <PerformanceSummary roomy={roomy} profile={shown.profile} baseline={baselineEntry ? { label: baselineEntry.name, profile: baselineEntry.value } : null}
                  onOpenFrame={(index) => { setFrame(index); store.selectView("timeline"); }} />
                : view === "scripts" ? <PerformanceScripts profile={shown.profile} onOpen={(entry) => void store.openSource(entry).then(showEditor)} />
                  : <PerformanceTimeline key={state.profiles.find((entry) => entry.value === shown.profile)?.id} roomy={roomy} profile={shown.profile} initialFrame={frame} />
                : <Empty className="h-full">
                  <EmptyHeader>
                    <EmptyTitle>{emptyTitle}</EmptyTitle>
                    <EmptyDescription>{recordable ? emptyText : "Start Play or Preview Build to measure the game."}</EmptyDescription>
                  </EmptyHeader>
                  <EmptyContent className="flex-row justify-center">
                    {recordable && !stop ? record("default") : null}
                    <Button size="sm" variant="outline" disabled={!idle} onClick={() => input.current?.click()}><FolderOpenIcon data-icon="inline-start" />Open Saved Result</Button>
                  </EmptyContent>
                </Empty>}
    </PanelFrame>
    {notice ? <p role={state.error ? "alert" : "status"} className={state.error ? "shrink-0 border-t border-border px-3 py-1 text-xs text-destructive" : "shrink-0 border-t border-border px-3 py-1 text-xs text-muted-foreground"}>
      <SelectableText>{notice}</SelectableText>
    </p> : null}
  </PlayToolPanel>;
}
