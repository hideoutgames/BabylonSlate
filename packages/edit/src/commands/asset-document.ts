import { sameSnapshot } from "../changed-paths";
import type { EditCommand } from "../command";
import { snapshotBytes } from "../snapshot-bytes";

export class SetAssetDocumentCommand implements EditCommand<Record<string, unknown>> {
  readonly type = "asset.setDocument";
  readonly from: Record<string, unknown>;
  readonly to: Record<string, unknown>;
  readonly mergeKey?: string;
  #fromBytes?: number;
  #toBytes?: number;
  /**
   * Retained snapshot cost. Each side is measured on first read and memoised,
   * and inverting or coalescing carries the measured sides, so each sample of
   * a merged gesture measures only its new `to`.
   */
  get byteSize(): number {
    this.#fromBytes ??= snapshotBytes(this.from);
    this.#toBytes ??= snapshotBytes(this.to);
    return this.#fromBytes + this.#toBytes;
  }

  constructor(
    from: Record<string, unknown>,
    to: Record<string, unknown>,
    mergeKey?: string,
  ) {
    this.from = from;
    this.to = to;
    this.mergeKey = mergeKey;
  }

  apply(doc: Record<string, unknown>): Record<string, unknown> {
    void doc;
    // Asset documents are treated as immutable values across edits; returning
    // `this.to` directly avoids a full structuredClone on every scrub sample.
    return this.to;
  }

  invert(): SetAssetDocumentCommand {
    const inverse = new SetAssetDocumentCommand(this.to, this.from);
    inverse.#fromBytes = this.#toBytes;
    inverse.#toBytes = this.#fromBytes;
    return inverse;
  }

  /** A gesture keeps only its first `from` and its latest `to`. */
  coalesce(next: EditCommand<Record<string, unknown>>): SetAssetDocumentCommand | undefined {
    if (!(next instanceof SetAssetDocumentCommand) || next.mergeKey !== this.mergeKey) return undefined;
    const merged = new SetAssetDocumentCommand(this.from, next.to, this.mergeKey);
    merged.#fromBytes = this.#fromBytes;
    merged.#toBytes = next.#toBytes;
    return merged;
  }

  /** The gesture ended where it began. */
  unchanged(): boolean {
    return sameSnapshot(this.from, this.to);
  }
}

/**
 * An asset edit that changed other files with it, such as an Enum member's delete and the values that held it. `linked`
 * says what, so Undo and Redo can change those too: their host reads it from the step they would run
 * (`DocumentEditStack.nextUndo` / `nextRedo`), changes the files, then runs the step. Null: this step stands alone.
 */
export class LinkedAssetDocumentCommand<TLinked = unknown> extends SetAssetDocumentCommand {
  /** Replaced when a Redo changes the other files again: they may hold other values by then. */
  linked: TLinked | null;

  constructor(from: Record<string, unknown>, to: Record<string, unknown>, linked: TLinked | null) {
    super(from, to);
    this.linked = linked;
  }

  override get byteSize(): number {
    return super.byteSize + snapshotBytes(this.linked);
  }
}

function documentSnapshot(payload: Record<string, unknown>, side: "from" | "to"): Record<string, unknown> {
  const value = payload[side];
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`asset.setDocument has no "${side}" document.`);
  }
  return value as Record<string, unknown>;
}

/** Revives a journaled edit; a record without both documents throws, so replay skips it. */
export function createSetAssetDocumentCommandFromJson(
  payload: Record<string, unknown>,
): SetAssetDocumentCommand {
  const mergeKey =
    typeof payload.mergeKey === "string" && payload.mergeKey.length > 0
      ? payload.mergeKey
      : undefined;
  return new SetAssetDocumentCommand(
    documentSnapshot(payload, "from"),
    documentSnapshot(payload, "to"),
    mergeKey,
  );
}
