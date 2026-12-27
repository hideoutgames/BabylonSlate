import type { EditCommand, StackEntry } from "./command";

export interface DocumentEditStackOptions {
  maxEntries: number;
  maxBytes: number;
}

export interface ApplyResult<TDoc> {
  doc: TDoc;
  command: EditCommand<TDoc>;
}

/**
 * What a forward edit left in Undo history. The edit itself always applies.
 * - `recorded`: a new Undo step, or merged into the open gesture's step.
 * - `cleared`: the step alone exceeded the byte budget, so all Undo history
 *   (including this step) was cleared and the edit cannot be undone.
 * - `cleared-gesture`: continues a gesture already `cleared`; nothing more is
 *   recorded, so Undo never stops part-way through that gesture.
 * - `unchanged`: the command returned the document it was given, so there is
 *   nothing to undo; Undo, Redo and the open gesture are left as they were.
 */
export type HistoryOutcome = "recorded" | "cleared" | "cleared-gesture" | "unchanged";

export interface EditApplyResult<TDoc> extends ApplyResult<TDoc> {
  history: HistoryOutcome;
}

export type HistoryAdmissionResult<TDoc> =
  | (ApplyResult<TDoc> & { ok: true; status: "applied" | "unchanged" })
  | {
      ok: false;
      reason: "history-budget" | "invalid-byte-size";
      requiredBytes: number | null;
      maxBytes: number;
    };

interface BudgetedEntry<TDoc> extends StackEntry<TDoc> {
  bytes: number;
}

/**
 * Invert a command and cost the entry by its larger direction. The forward
 * size is measured first so an inverse holding the same snapshots can reuse it.
 */
function invertMeasured<TDoc>(
  command: EditCommand<TDoc>,
): { inverse: EditCommand<TDoc>; bytes: number } {
  const forwardBytes = command.byteSize;
  const inverse = command.invert();
  return { inverse, bytes: Math.max(forwardBytes, inverse.byteSize) };
}

/**
 * Per-document undo/redo stack with entry + byte budgets and merge-key
 * coalescing. EditSession owns its lifetime, including retention after the
 * document closes.
 */
export class DocumentEditStack<TDoc> {
  private maxEntries: number;
  private maxBytes: number;
  private undoStack: BudgetedEntry<TDoc>[] = [];
  private redoStack: BudgetedEntry<TDoc>[] = [];
  /** Running totals of the entries' `bytes`, so budget checks never rescan history. */
  private undoByteTotal = 0;
  private redoByteTotal = 0;
  private mergeOpen = false;
  /** Merge key of the open gesture whose history was cleared for size. */
  private clearedMergeKey: string | undefined;
  /** The Undo step the open gesture coalesced into, checked for a net no-op when the gesture ends. */
  private coalescedEntry: BudgetedEntry<TDoc> | undefined;
  /** The step `endGesture` closed last, which `resumeGesture` may open again; none when it closed no open gesture. */
  private endedEntry: BudgetedEntry<TDoc> | undefined;

  constructor(options: DocumentEditStackOptions) {
    this.maxEntries = Math.max(1, options.maxEntries);
    this.maxBytes = Math.max(1, options.maxBytes);
  }

  get byteBudget(): number { return this.maxBytes; }

  /** Change the limits; history over the new limits is evicted oldest first. */
  configure(options: Partial<DocumentEditStackOptions>): void {
    if (options.maxEntries !== undefined) this.maxEntries = Math.max(1, options.maxEntries);
    if (options.maxBytes !== undefined) this.maxBytes = Math.max(1, options.maxBytes);
    this.trim();
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  /** The step Undo would revert next. */
  get nextUndo(): EditCommand<TDoc> | undefined {
    return this.undoStack[this.undoStack.length - 1]?.command;
  }

  /** The step Redo would run next. */
  get nextRedo(): EditCommand<TDoc> | undefined {
    return this.redoStack[this.redoStack.length - 1]?.command;
  }

  get undoDepth(): number {
    return this.undoStack.length;
  }

  get undoBytes(): number {
    return this.undoByteTotal;
  }

  /** Recorded bytes held by both the Undo and the Redo entries. */
  get historyBytes(): number {
    return this.undoByteTotal + this.redoByteTotal;
  }

  /** Every command Undo or Redo could run: both directions of each recorded step. */
  *commands(): IterableIterator<EditCommand<TDoc>> {
    for (const { command, inverse } of [...this.undoStack, ...this.redoStack]) {
      yield command;
      yield inverse;
    }
  }

  /**
   * `amend` joins a keyed command to the latest Undo step with the same key
   * even after its gesture ended (a placement finished once its actor loaded).
   */
  apply(doc: TDoc, command: EditCommand<TDoc>, options?: { amend?: boolean }): EditApplyResult<TDoc> {
    const next = command.apply(doc);
    // A no-op (such as an Add whose id already exists) has an inverse that
    // would undo state this command never created, so it records nothing.
    if (next === doc) return { doc, command, history: "unchanged" };
    const continuesGesture =
      (this.mergeOpen || options?.amend === true) && command.mergeKey !== undefined;
    if (continuesGesture && command.mergeKey === this.clearedMergeKey) {
      this.clearRedo();
      return { doc: next, command, history: "cleared-gesture" };
    }
    const top = this.undoStack[this.undoStack.length - 1];
    let entry: BudgetedEntry<TDoc>;
    // Inverting and measuring can throw, so both run before history changes:
    // a failed edit leaves Undo, Redo and the open gesture's entry intact.
    if (continuesGesture && top && top.command.mergeKey === command.mergeKey) {
      const coalesced = top.command.coalesce?.(command);
      // One command from the gesture's start to its latest state. Otherwise
      // keep the inverse from the first gesture event and update the forward
      // cmd: the group retains the first inverse as well as the last forward
      // snapshots, so a small final value cannot hide a large original payload.
      const merged = coalesced
        ? { command: coalesced, ...invertMeasured(coalesced) }
        : {
            command,
            inverse: top.inverse,
            bytes: top.inverse.byteSize + command.byteSize,
          };
      this.clearRedo();
      this.undoByteTotal += merged.bytes - top.bytes;
      Object.assign(top, merged);
      entry = top;
      this.coalescedEntry = coalesced ? top : undefined;
    } else {
      // Inverting only here: a merged step never needs its own inverse.
      entry = { command, ...invertMeasured(command) };
      this.clearRedo();
      this.pushUndo(entry);
      this.coalescedEntry = undefined;
    }
    this.clearedMergeKey = undefined;
    this.mergeOpen = true;
    this.trim();
    if (this.undoStack[this.undoStack.length - 1] === entry) {
      return { doc: next, command, history: "recorded" };
    }
    this.clearedMergeKey = command.mergeKey;
    return { doc: next, command, history: "cleared" };
  }

  /**
   * Apply one separate undo step only when its complete forward and inverse
   * costs fit. Rejection (or a throwing pure command) changes neither stack.
   * Unlike ordinary edits, both sizes must be whole, non-negative byte counts.
   */
  applyWithHistoryAdmission(
    doc: TDoc,
    command: EditCommand<TDoc>,
  ): HistoryAdmissionResult<TDoc> {
    const inverse = command.invert();
    const forwardBytes = command.byteSize;
    const inverseBytes = inverse.byteSize;
    if (
      !Number.isSafeInteger(forwardBytes) || forwardBytes < 0 ||
      !Number.isSafeInteger(inverseBytes) || inverseBytes < 0 ||
      !Number.isSafeInteger(forwardBytes + inverseBytes)
    ) {
      return { ok: false, reason: "invalid-byte-size", requiredBytes: null, maxBytes: this.maxBytes };
    }
    const bytes = forwardBytes + inverseBytes;
    if (bytes > this.maxBytes) {
      return { ok: false, reason: "history-budget", requiredBytes: bytes, maxBytes: this.maxBytes };
    }
    const next = command.apply(doc);
    if (next === doc) return { ok: true, status: "unchanged", doc, command };
    this.pushUndo({ command, inverse, bytes });
    this.clearRedo();
    // A later ordinary gesture must not merge into this discrete transaction.
    this.endGesture();
    this.trim();
    return { ok: true, status: "applied", doc: next, command };
  }

  undo(doc: TDoc): ApplyResult<TDoc> | null {
    this.endGesture();
    const entry = this.undoStack.pop();
    if (!entry) return null;
    this.undoByteTotal -= entry.bytes;
    const next = entry.inverse.apply(doc);
    this.redoStack.push(entry);
    this.redoByteTotal += entry.bytes;
    return { doc: next, command: entry.inverse };
  }

  redo(doc: TDoc): ApplyResult<TDoc> | null {
    this.endGesture();
    const entry = this.redoStack.pop();
    if (!entry) return null;
    this.redoByteTotal -= entry.bytes;
    const next = entry.command.apply(doc);
    this.pushUndo(entry);
    this.trim();
    return { doc: next, command: entry.command };
  }

  clear(): void {
    this.endGesture();
    this.undoStack = [];
    this.undoByteTotal = 0;
    this.clearRedo();
  }

  /**
   * Prevent the next edit from coalescing with a completed gesture. A gesture
   * that coalesced back to where it began (`unchanged`) leaves no Undo step;
   * returns true when that step was dropped.
   */
  endGesture(): boolean {
    const coalesced = this.coalescedEntry;
    this.coalescedEntry = undefined;
    this.endedEntry = this.mergeOpen ? this.undoStack[this.undoStack.length - 1] : undefined;
    this.mergeOpen = false;
    this.clearedMergeKey = undefined;
    if (
      !coalesced ||
      this.undoStack[this.undoStack.length - 1] !== coalesced ||
      coalesced.command.unchanged?.() !== true
    ) {
      return false;
    }
    this.undoStack.pop();
    this.undoByteTotal -= coalesced.bytes;
    return true;
  }

  /**
   * Opens the gesture `endGesture` closed last again, while its step is still the latest and nothing was edited since:
   * a field that corrects what was typed as it loses focus is still the edit that Enter or the press just ended.
   */
  resumeGesture(): void {
    const ended = this.endedEntry;
    this.endedEntry = undefined;
    if (this.mergeOpen || !ended || this.undoStack[this.undoStack.length - 1] !== ended) return;
    this.mergeOpen = true;
  }

  private pushUndo(entry: BudgetedEntry<TDoc>): void {
    this.undoStack.push(entry);
    this.undoByteTotal += entry.bytes;
  }

  private clearRedo(): void {
    this.redoStack = [];
    this.redoByteTotal = 0;
  }

  private trim(): void {
    while (
      this.undoStack.length > this.maxEntries ||
      (this.undoByteTotal > this.maxBytes && this.undoStack.length > 0)
    ) {
      this.undoByteTotal -= this.undoStack.shift()!.bytes;
    }
  }
}
