import {
  memo,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import {
  applyConsoleCompletion,
  suggestConsoleCompletions,
  type ConsoleCompletionContext,
  type RegisteredCommand,
} from "@haptic/debugger";
import { SelectableText, isCoarsePointerEnvironment } from "@haptic/editor-kit";
import { Button, buttonVariants } from "@haptic/ui/components/button";
import { Input } from "@haptic/ui/components/input";
import { ScrollArea } from "@haptic/ui/components/scroll-area";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@haptic/ui/components/sheet";
import { cn } from "@haptic/ui/lib/utils";
import { XIcon } from "lucide-react";
import {
  mergeDebugConsoleTranscript,
  type DebugConsoleTranscriptEntry,
} from "../lib/debug-console-transcript";

export type ConsoleExecuteResult = { success: boolean; output: string };

/** IDs increase throughout a session, including while the console is closed. */
export type DebugConsoleLogEntry = {
  id: number;
  timestamp: number;
  severity: string;
  message: string;
};

export type DebugConsoleProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  commands: readonly RegisteredCommand[];
  completionContext?: ConsoleCompletionContext;
  logs?: readonly DebugConsoleLogEntry[];
  onExecute: (
    line: string,
  ) => ConsoleExecuteResult | Promise<ConsoleExecuteResult>;
};

const ACCESSORY = ['"', "'", "=", ":", ",", ".", "/", "-", "Tab"] as const;
const NO_LOGS: readonly DebugConsoleLogEntry[] = [];
const TRANSCRIPT_LIMIT = 500;

type TranscriptEntry = DebugConsoleTranscriptEntry;

const isWarning = (severity: string) =>
  severity === "warning" || severity === "warn";

/** Rows keep identity across renders, so draft, stats, and inspect polls skip them. */
const TranscriptRow = memo(function TranscriptRow({
  entry,
}: {
  entry: TranscriptEntry;
}) {
  return (
    <div
      className={cn(
        "whitespace-pre-wrap break-words",
        entry.severity === "error"
          ? "text-destructive"
          : isWarning(entry.severity)
            ? "text-(--warning)"
            : entry.severity === "command"
              ? "text-foreground"
              : entry.severity === "info"
                ? "text-muted-foreground"
                : "text-foreground/85",
      )}
      data-testid={entry.testId}
      data-severity={entry.severity}
    >
      <SelectableText>{entry.text}</SelectableText>
    </div>
  );
});

function commandUsage(command: RegisteredCommand): string {
  return command.parameters
    .map((parameter) => {
      const type =
        parameter.type === "bool"
          ? "on|off"
          : (parameter.enumValues?.join("|") ?? parameter.type);
      const value = `${parameter.name}: ${type}`;
      return parameter.optional || parameter.defaultValue !== undefined
        ? `[${value}]`
        : `<${value}>`;
    })
    .join(" ");
}

/** Flat console over the running view, shared by Play and Preview Build. */
export function DebugConsole({
  open,
  onOpenChange,
  commands,
  completionContext,
  logs = NO_LOGS,
  onExecute,
}: DebugConsoleProps) {
  const bodyRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const transcriptEndRef = useRef<HTMLDivElement>(null);
  const suggestionsRef = useRef<HTMLDivElement>(null);
  const followOutputRef = useRef(true);
  const commandIdRef = useRef(0);
  const executingRef = useRef(false);
  const busyNoticeRef = useRef(false);
  const draftBeforeHistoryRef = useRef("");
  const listId = useId();
  const [draft, setDraft] = useState("");
  const [entries, setEntries] = useState<TranscriptEntry[]>([]);
  const [history, setHistory] = useState<string[]>([]);
  const [historyIndex, setHistoryIndex] = useState<number | null>(null);
  const [activeSuggestion, setActiveSuggestion] = useState(0);
  const [clearedLogId, setClearedLogId] = useState(-Infinity);
  const [executing, setExecuting] = useState(false);
  const [copyStatus, setCopyStatus] = useState("");
  // Terminal block caret: null while unfocused or while a range is selected.
  const [caret, setCaret] = useState<{ index: number; scrollLeft: number; font: string; inset: string } | null>(null);
  const syncCaret = useCallback(() => {
    const input = inputRef.current;
    if (!input || document.activeElement !== input || input.selectionStart !== input.selectionEnd) {
      setCaret(null);
      return;
    }
    const style = getComputedStyle(input);
    setCaret({ index: input.selectionStart ?? input.value.length, scrollLeft: input.scrollLeft, font: style.font, inset: style.paddingLeft });
  }, []);
  // History, completion and submit replace the value, which moves the caret.
  useLayoutEffect(syncCaret, [draft, syncCaret]);
  const suggestions = useMemo(
    () =>
      draft
        ? suggestConsoleCompletions(draft, commands, completionContext)
        : [],
    [draft, commands, completionContext],
  );
  const selectedIndex = Math.min(
    activeSuggestion,
    Math.max(0, suggestions.length - 1),
  );
  const selectedSuggestion = suggestions[selectedIndex];
  const transcript = useMemo(
    () =>
      mergeDebugConsoleTranscript(entries, logs, clearedLogId, TRANSCRIPT_LIMIT),
    [entries, logs, clearedLogId],
  );
  const counts = useMemo(() => {
    let errors = 0;
    let warnings = 0;
    for (const entry of transcript) {
      if (entry.severity === "error") errors++;
      else if (isWarning(entry.severity)) warnings++;
    }
    return { errors, warnings };
  }, [transcript]);

  useEffect(() => {
    if (open && followOutputRef.current)
      transcriptEndRef.current?.scrollIntoView?.({ block: "end" });
  }, [transcript, open]);
  useEffect(() => {
    suggestionsRef.current
      ?.querySelector('[aria-selected="true"]')
      ?.scrollIntoView?.({ block: "nearest" });
  }, [selectedIndex, selectedSuggestion]);

  const updateDraft = (value: string) => {
    setDraft(value);
    setHistoryIndex(null);
    setActiveSuggestion(0);
  };
  const submit = async (line: string) => {
    const trimmed = line.trim();
    if (!trimmed || executingRef.current) return;
    executingRef.current = true;
    busyNoticeRef.current = false;
    setExecuting(true);
    const id = commandIdRef.current++;
    followOutputRef.current = true;
    setEntries((previous) =>
      [
        ...previous,
        {
          id: `command-${id}`,
          timestamp: Date.now(),
          text: `> ${trimmed}`,
          severity: "command",
        },
      ].slice(-TRANSCRIPT_LIMIT),
    );
    setHistory((previous) => [...previous, trimmed].slice(-TRANSCRIPT_LIMIT));
    updateDraft("");
    try {
      let result: ConsoleExecuteResult;
      try {
        result = await onExecute(trimmed);
      } catch (error) {
        result = {
          success: false,
          output: error instanceof Error ? error.message : String(error),
        };
      }
      if (result.output)
        setEntries((previous) =>
          [
            ...previous,
            {
              id: `result-${id}`,
              timestamp: Date.now(),
              text: result.output,
              severity: result.success ? "result" : "error",
              testId: `debug-console-output-${id}`,
            },
          ].slice(-TRANSCRIPT_LIMIT),
        );
    } finally {
      executingRef.current = false;
      setExecuting(false);
    }
  };
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    void submit(draft);
  };
  const applySuggestion = (suggestion: string) => {
    updateDraft(applyConsoleCompletion(draft, suggestion, commands));
    inputRef.current?.focus();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter" && executingRef.current && !event.nativeEvent.isComposing) {
      // The Run button is disabled meanwhile, so the browser submits nothing; say why the line stays.
      event.preventDefault();
      if (busyNoticeRef.current) return;
      busyNoticeRef.current = true;
      setEntries((previous) =>
        [
          ...previous,
          {
            id: `busy-${commandIdRef.current}`,
            timestamp: Date.now(),
            text: "A command is still running. Run this one when it finishes.",
            severity: "info",
            testId: "debug-console-busy",
          },
        ].slice(-TRANSCRIPT_LIMIT),
      );
      return;
    }
    if (event.key === "Tab" && suggestions[selectedIndex]) {
      event.preventDefault();
      applySuggestion(suggestions[selectedIndex]!);
      return;
    }
    if (
      (event.key === "ArrowUp" || event.key === "ArrowDown") &&
      historyIndex === null &&
      suggestions.length > 0
    ) {
      event.preventDefault();
      const direction = event.key === "ArrowDown" ? 1 : -1;
      setActiveSuggestion(
        (selectedIndex + direction + suggestions.length) % suggestions.length,
      );
      return;
    }
    if (event.key === "ArrowUp" && history.length > 0) {
      event.preventDefault();
      if (historyIndex === null) draftBeforeHistoryRef.current = draft;
      const next =
        historyIndex === null
          ? history.length - 1
          : Math.max(0, historyIndex - 1);
      setHistoryIndex(next);
      setDraft(history[next] ?? "");
    } else if (event.key === "ArrowDown" && historyIndex !== null) {
      event.preventDefault();
      const next = historyIndex + 1;
      if (next >= history.length) {
        setHistoryIndex(null);
        setDraft(draftBeforeHistoryRef.current);
      } else {
        setHistoryIndex(next);
        setDraft(history[next] ?? "");
      }
    }
  };
  const insert = (token: string) => {
    if (token === "Tab") {
      if (suggestions[selectedIndex])
        applySuggestion(suggestions[selectedIndex]!);
    } else {
      updateDraft(`${draft}${token}`);
      inputRef.current?.focus();
    }
  };
  const clearTranscript = () => {
    setEntries([]);
    // Log ids increase, so the newest log carries the highest id.
    setClearedLogId((previous) => Math.max(previous, logs.at(-1)?.id ?? previous));
    setCopyStatus("");
  };
  const copyTranscript = async () => {
    try {
      await navigator.clipboard.writeText(
        transcript.map((entry) => entry.text).join("\n"),
      );
      setCopyStatus("Copied");
    } catch {
      setCopyStatus("Copy Failed");
    }
  };

  return (
    // The game keeps running and taking input while the console is open, so only
    // Escape and the close button dismiss it, never a press or focus move outside.
    <Sheet open={open} onOpenChange={onOpenChange} modal={false} disablePointerDismissal>
      <SheetContent
        side="bottom"
        showCloseButton={false}
        showOverlay={false}
        className="w-full rounded-none border-t-border bg-background/92 font-mono text-xs shadow-none backdrop-blur-sm data-[side=bottom]:h-[min(40dvh,22rem)] pointer-coarse:data-[side=bottom]:h-[min(50dvh,26rem)]"
        bodyClassName="gap-0 overflow-hidden"
        data-testid="debug-console"
        // Opened from a toolbar button, so Base UI reports no interaction type. Touch and pen
        // environments keep the transcript focused so the on-screen keyboard stays down.
        initialFocus={(interaction) =>
          isCoarsePointerEnvironment() && interaction !== "keyboard" ? bodyRef.current : inputRef.current
        }
        onKeyDown={(event) => event.stopPropagation()}
        onKeyUp={(event) => event.stopPropagation()}
      >
        <SheetHeader className="h-6 flex-row items-center gap-3 border-b bg-panel-header/80 py-0 pr-0.5 pl-2 pointer-coarse:h-[var(--touch-control)]">
          <SheetTitle className="font-mono text-xs font-medium text-muted-foreground">
            Console
          </SheetTitle>
          <span className="text-[11px] text-muted-foreground/70 tabular-nums">
            {transcript.length} {transcript.length === 1 ? "line" : "lines"}
            {counts.errors ? (
              <span className="text-destructive">
                {" · "}
                {counts.errors} {counts.errors === 1 ? "error" : "errors"}
              </span>
            ) : null}
            {counts.warnings ? (
              <span className="text-(--warning)">
                {" · "}
                {counts.warnings} {counts.warnings === 1 ? "warning" : "warnings"}
              </span>
            ) : null}
          </span>
          <div className="ml-auto flex shrink-0 items-center">
            <Button
              type="button"
              size="xs"
              variant="ghost"
              className="h-5 font-sans text-[11px] text-muted-foreground pointer-coarse:min-h-[var(--touch-control)]"
              data-testid="debug-console-clear"
              onClick={clearTranscript}
            >
              Clear
            </Button>
            <Button
              type="button"
              size="xs"
              variant="ghost"
              className="h-5 font-sans text-[11px] text-muted-foreground pointer-coarse:min-h-[var(--touch-control)]"
              data-testid="debug-console-copy"
              onClick={() => void copyTranscript()}
            >
              {copyStatus || "Copy Transcript"}
            </Button>
            <SheetClose
              render={
                <Button
                  variant="ghost"
                  size="icon-xs"
                  className="size-5 text-muted-foreground pointer-coarse:size-[var(--touch-control)]"
                  aria-label="Close"
                  title="Close (Esc)"
                />
              }
            >
              <XIcon />
            </SheetClose>
          </div>
        </SheetHeader>
        <div className="relative flex min-h-0 flex-1 flex-col">
          <ScrollArea
            className="min-h-0 flex-1"
            // The inner viewport scrolls and scroll does not bubble; capture it here.
            onScrollCapture={(event) => {
              const viewport = event.target as HTMLElement;
              followOutputRef.current =
                viewport.scrollHeight -
                  viewport.scrollTop -
                  viewport.clientHeight <
                48;
            }}
          >
            <div
              ref={bodyRef}
              tabIndex={-1}
              className="flex min-h-full flex-col justify-end px-2 py-1 leading-[18px] outline-none"
              data-testid="debug-console-transcript"
              role="log"
              aria-label="Play Console Output"
              aria-live="polite"
            >
              {transcript.map((entry) => (
                <TranscriptRow key={entry.id} entry={entry} />
              ))}
              <div ref={transcriptEndRef} />
            </div>
          </ScrollArea>
          {suggestions.length > 0 ? (
            <div
              ref={suggestionsRef}
              id={listId}
              role="listbox"
              aria-label="Console Suggestions"
              className="absolute bottom-0 left-6 z-10 max-h-[min(24dvh,12rem)] w-[min(44rem,calc(100%-2rem))] overflow-y-auto overscroll-y-contain border bg-popover py-0.5 shadow-md touch-pan-y"
              data-testid="debug-console-suggestions"
            >
              {suggestions.map((name, index) => {
                const command = commands.find((entry) => entry.name === name);
                return (
                  <div
                    key={name}
                    id={`${listId}-${index}`}
                    role="option"
                    tabIndex={-1}
                    aria-selected={index === selectedIndex}
                    className={cn(
                      buttonVariants({ variant: "ghost", size: "xs" }),
                      "flex h-auto min-h-5 w-full justify-start gap-3 rounded-none px-2 py-0 text-left font-mono text-xs font-normal touch-pan-y pointer-coarse:min-h-[var(--touch-control)]",
                      index === selectedIndex && "bg-accent text-accent-foreground",
                    )}
                    data-testid={`debug-console-suggest-${name}`}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => applySuggestion(name)}
                  >
                    <span className="shrink-0">{name}</span>
                    {command ? (
                      <span className="min-w-0 truncate text-muted-foreground">
                        {commandUsage(command)}
                        {command.parameters.length ? "  " : ""}
                        <span className="font-sans">— {command.description}</span>
                      </span>
                    ) : null}
                  </div>
                );
              })}
            </div>
          ) : null}
        </div>
        <form
          className="flex h-7 shrink-0 items-center gap-1 border-t pr-0.5 pl-2 pointer-coarse:h-[calc(var(--touch-control)+4px)]"
          onSubmit={onSubmit}
        >
          <span aria-hidden="true" className="shrink-0 text-muted-foreground">
            &gt;
          </span>
          <div className="relative flex min-w-0 flex-1 items-center">
            <Input
              ref={inputRef}
              className="h-6 min-w-0 flex-1 rounded-none border-0 bg-transparent px-1 font-mono text-xs caret-transparent shadow-none focus-visible:ring-0 dark:bg-transparent pointer-coarse:min-h-[var(--touch-control)]"
              value={draft}
              onChange={(event) => updateDraft(event.target.value)}
              onKeyDown={onKeyDown}
              onSelect={syncCaret}
              onFocus={syncCaret}
              onBlur={() => setCaret(null)}
              onScroll={syncCaret}
              aria-label="Console command"
              role="combobox"
              aria-autocomplete="list"
              aria-expanded={suggestions.length > 0}
              aria-controls={suggestions.length > 0 ? listId : undefined}
              aria-activedescendant={
                suggestions.length > 0 ? `${listId}-${selectedIndex}` : undefined
              }
              data-testid="debug-console-input"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              autoFocus={false}
            />
            {caret ? (
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 flex items-center overflow-hidden whitespace-pre"
                style={{ font: caret.font, paddingLeft: caret.inset }}
              >
                <span style={{ transform: `translateX(${-caret.scrollLeft}px)` }}>
                  <span className="invisible">{draft.slice(0, caret.index)}</span>
                  <span
                    className="inline-block h-[1.2em] w-[1ch] align-[-0.25em] animate-caret-blink bg-foreground/60 motion-reduce:animate-none"
                    data-testid="debug-console-caret"
                  />
                </span>
              </span>
            ) : null}
          </div>
          <Button
            type="submit"
            size="xs"
            variant="ghost"
            className="h-5 font-sans text-[11px] text-muted-foreground pointer-coarse:min-h-[var(--touch-control)]"
            disabled={executing || !draft.trim()}
            data-testid="debug-console-submit"
          >
            {executing ? "Running" : "Run"}
          </Button>
        </form>
        <div
          className="hidden shrink-0 flex-wrap gap-1 px-2 pb-1 pointer-coarse:flex"
          data-testid="debug-console-accessory"
        >
          {ACCESSORY.map((token) => (
            <Button
              key={token}
              type="button"
              variant="secondary"
              size="touch-icon"
              aria-label={token === "Tab" ? "Tab" : `Insert ${token}`}
              onClick={() => insert(token)}
            >
              {token === "Tab" ? "⇥" : token}
            </Button>
          ))}
        </div>
      </SheetContent>
    </Sheet>
  );
}
