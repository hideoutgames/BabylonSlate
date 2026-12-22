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
import { ToggleGroup, ToggleGroupItem } from "@haptic/ui/components/toggle-group";
import { cn } from "@haptic/ui/lib/utils";
import { CheckIcon, ChevronRightIcon, CircleXIcon, CopyIcon, CornerDownLeftIcon, Trash2Icon, TriangleAlertIcon } from "lucide-react";
import {
  mergeDebugConsoleTranscript,
  type DebugConsoleTranscriptEntry,
} from "../lib/debug-console-transcript";
import { IconActionButton } from "./icon-action-button";
import { PlayToolPanel } from "./play-tool-panel";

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

/** Which lines show: all, or only the errors or the warnings. */
type LineFilter = "all" | "errors" | "warnings";
const matchesFilter = (entry: TranscriptEntry, filter: LineFilter) =>
  filter === "all" || (filter === "errors" ? entry.severity === "error" : isWarning(entry.severity));

/** Rows keep identity across renders, so draft, stats, and inspect polls skip them. */
const TranscriptRow = memo(function TranscriptRow({
  entry,
}: {
  entry: TranscriptEntry;
}) {
  const error = entry.severity === "error";
  const warning = isWarning(entry.severity);
  const command = entry.severity === "command";
  const Mark = error ? CircleXIcon : warning ? TriangleAlertIcon : command ? ChevronRightIcon : null;
  return (
    <div
      className={cn(
        "flex gap-2 px-3 py-0.5 text-foreground/85",
        error && "bg-destructive/10 text-destructive",
        warning && "bg-(--warning)/10 text-(--warning)",
        command && "mt-1 font-semibold text-foreground",
        entry.severity === "info" && "text-muted-foreground",
      )}
      data-testid={entry.testId}
      data-severity={entry.severity}
    >
      <span className="flex h-[18px] w-3.5 shrink-0 items-center">
        {Mark ? <Mark className="size-3.5" aria-hidden="true" /> : null}
        {error || warning ? <span className="sr-only">{error ? "Error:" : "Warning:"}</span> : null}
      </span>
      <SelectableText className="min-w-0 flex-1 whitespace-pre-wrap break-words">{entry.text}</SelectableText>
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

/** The console over the running game, shared by Play, Simulate and Preview Build. */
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
  const [copied, setCopied] = useState<"" | "Copied" | "Copy Failed">("");
  const [filter, setFilter] = useState<LineFilter>("all");
  const [typing, setTyping] = useState(false);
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
  const shown = useMemo(() => transcript.filter((entry) => matchesFilter(entry, filter)), [filter, transcript]);

  // Suggestions take room from the output, so the last lines stay in view above them.
  const suggesting = suggestions.length > 0;
  useEffect(() => {
    if (open && followOutputRef.current)
      transcriptEndRef.current?.scrollIntoView?.({ block: "end" });
  }, [shown, suggesting, open]);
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
          text: trimmed,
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
    setCopied("");
    setFilter("all");
  };
  const copyTranscript = async () => {
    try {
      await navigator.clipboard.writeText(
        shown.map((entry) => (entry.severity === "command" ? `> ${entry.text}` : entry.copyText ?? entry.text)).join("\n"),
      );
      setCopied("Copied");
    } catch {
      setCopied("Copy Failed");
    }
  };

  return (
    <PlayToolPanel
      tool="console"
      open={open}
      onOpenChange={onOpenChange}
      data-testid="debug-console"
      // Opened from a toolbar button, so Base UI reports no interaction type. Touch and pen
      // environments keep the transcript focused so the on-screen keyboard stays down.
      initialFocus={(interaction) =>
        isCoarsePointerEnvironment() && interaction !== "keyboard" ? bodyRef.current : inputRef.current
      }
      onKeyDown={(event) => event.stopPropagation()}
      onKeyUp={(event) => event.stopPropagation()}
      status={(
        <ToggleGroup
          variant="outline"
          size="sm"
          spacing={0}
          aria-label="Show Lines"
          value={[filter]}
          onValueChange={(value) => setFilter((value[0] as LineFilter | undefined) ?? "all")}
        >
          <ToggleGroupItem value="all" data-testid="debug-console-filter-all">All<span className="text-muted-foreground tabular-nums">{transcript.length}</span></ToggleGroupItem>
          <ToggleGroupItem value="errors" aria-label={`Errors ${counts.errors}`} data-testid="debug-console-filter-errors">
            <CircleXIcon data-icon="inline-start" className={cn(counts.errors > 0 && "text-destructive")} />
            <span className="tabular-nums">{counts.errors}</span>
          </ToggleGroupItem>
          <ToggleGroupItem value="warnings" aria-label={`Warnings ${counts.warnings}`} data-testid="debug-console-filter-warnings">
            <TriangleAlertIcon data-icon="inline-start" className={cn(counts.warnings > 0 && "text-(--warning)")} />
            <span className="tabular-nums">{counts.warnings}</span>
          </ToggleGroupItem>
        </ToggleGroup>
      )}
      actions={<>
        <IconActionButton label={copied || "Copy Transcript"} variant="ghost" size="icon-sm" data-testid="debug-console-copy" onClick={() => void copyTranscript()}>
          {copied === "Copied" ? <CheckIcon /> : <CopyIcon />}
        </IconActionButton>
        <IconActionButton label="Clear" variant="ghost" size="icon-sm" data-testid="debug-console-clear" onClick={clearTranscript}>
          <Trash2Icon />
        </IconActionButton>
      </>}
    >
      <ScrollArea
        className="min-h-0 flex-1 border-t border-border"
        // The inner viewport scrolls and scroll does not bubble; capture it here.
        onScrollCapture={(event) => {
          const viewport = event.target as HTMLElement;
          followOutputRef.current =
            viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight < 48;
        }}
      >
        <div
          ref={bodyRef}
          tabIndex={-1}
          className="flex min-h-full flex-col py-1 font-mono text-xs leading-[18px] outline-none"
          data-testid="debug-console-transcript"
          role="log"
          aria-label="Play Console Output"
          aria-live="polite"
        >
          {shown.map((entry) => (
            <TranscriptRow key={entry.id} entry={entry} />
          ))}
          {shown.length === 0 ? (
            <p className="px-3 font-sans text-sm text-muted-foreground" data-testid="debug-console-empty">
              {filter === "errors" ? "No Errors." : filter === "warnings" ? "No Warnings." : "The game's log shows here. Type help to list the commands."}
            </p>
          ) : null}
          <div ref={transcriptEndRef} />
        </div>
      </ScrollArea>
      {suggesting ? (
        <div
          ref={suggestionsRef}
          id={listId}
          role="listbox"
          aria-label="Console Suggestions"
          className="max-h-[min(40%,13rem)] shrink-0 overflow-y-auto overscroll-y-contain border-t border-border bg-popover p-1 touch-pan-y"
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
                  buttonVariants({ variant: "ghost", size: "sm" }),
                  "flex h-auto min-h-6 w-full justify-start gap-3 rounded-md px-2 py-0.5 text-left font-mono text-xs font-normal touch-pan-y pointer-coarse:min-h-[var(--touch-control)]",
                  index === selectedIndex && "bg-accent text-accent-foreground",
                )}
                data-testid={`debug-console-suggest-${name}`}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => applySuggestion(name)}
              >
                <span className="shrink-0 font-semibold">{name}</span>
                {command ? (
                  <span className="min-w-0 truncate text-muted-foreground">
                    {commandUsage(command)}
                    {command.parameters.length ? "  " : ""}
                    <span className="font-sans">{command.description}</span>
                  </span>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : null}
      <form
        className="flex min-h-8 shrink-0 items-center gap-1 border-t border-border pr-1 pl-3 pointer-coarse:min-h-[calc(var(--touch-control)+4px)]"
        onSubmit={onSubmit}
      >
        <ChevronRightIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
        <div className="relative flex min-w-0 flex-1 items-center">
          <Input
            ref={inputRef}
            className="h-7 min-w-0 flex-1 rounded-none border-0 bg-transparent px-1 font-mono text-xs caret-transparent shadow-none focus-visible:ring-0 dark:bg-transparent pointer-coarse:min-h-[var(--touch-control)]"
            value={draft}
            onChange={(event) => updateDraft(event.target.value)}
            onKeyDown={onKeyDown}
            onSelect={syncCaret}
            onFocus={() => { setTyping(true); syncCaret(); }}
            onBlur={() => { setTyping(false); setCaret(null); }}
            onScroll={syncCaret}
            // The block caret stands at the start of an empty line, so the hint shows only without it.
            placeholder={caret ? undefined : "Type a command"}
            aria-label="Console command"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={suggesting}
            aria-controls={suggesting ? listId : undefined}
            aria-activedescendant={
              suggesting ? `${listId}-${selectedIndex}` : undefined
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
          size="sm"
          variant={draft.trim() ? "default" : "ghost"}
          className="font-sans"
          disabled={executing || !draft.trim()}
          data-testid="debug-console-submit"
        >
          <CornerDownLeftIcon data-icon="inline-start" />
          {executing ? "Running" : "Run"}
        </Button>
      </form>
      {/* Keys an on-screen keyboard hides, while it is up. */}
      {typing ? <div
        className="hidden shrink-0 gap-1 px-2 pb-1 pointer-coarse:flex"
        data-testid="debug-console-accessory"
        // Keeps the focus, and so the keyboard, in the line.
        onPointerDown={(event) => event.preventDefault()}
        onMouseDown={(event) => event.preventDefault()}
      >
        {ACCESSORY.map((token) => (
          <Button
            key={token}
            type="button"
            variant="secondary"
            size="touch-icon"
            // One line at any width.
            className="min-w-0! max-w-10 flex-1"
            aria-label={token === "Tab" ? "Tab" : `Insert ${token}`}
            onClick={() => insert(token)}
          >
            {token === "Tab" ? "⇥" : token}
          </Button>
        ))}
      </div> : null}
    </PlayToolPanel>
  );
}
