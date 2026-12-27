export interface StackFrame {
  functionName: string;
  url: string;
  line: number;
  column: number;
}

export interface AnchorEntry {
  line: number;
  column: number;
  assetGuid: string;
  graphId: string;
  nodeId: string;
  bodyLine?: number;
  btNodeId?: string;
  /** `ScriptAnchorPayload.bodyColumnMap`: present on a Code asset's line, whose frame columns map to authored ones. */
  bodyColumnMap?: readonly number[];
  /** Set by `mapStackToAnchor` on a line with a column map: the authored column of the frame that hit it. */
  bodyColumn?: number;
}

// Any URL scheme: `haptic:` sources, and the page or worker's own code over `https:`, `blob:`, `file:`, `app:` (desktop)
// or `capacitor:` (iOS), whose frames a stack interleaves with them.
const V8_FRAME =
  /^\s*at\s+(?:(.+?)\s+\()?([a-zA-Z][\w+.-]*:.+?):(\d+):(\d+)\)?\s*$/;
const WEBKIT_FRAME =
  /^(?:(.*)@)?([a-zA-Z][\w+.-]*:.+?):(\d+):(\d+)\s*$/;

export function parseStackFrames(stack: string): StackFrame[] {
  const frames: StackFrame[] = [];
  for (const raw of stack.split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("Error")) continue;
    let match = line.match(V8_FRAME);
    if (match) {
      frames.push({
        functionName: match[1] ?? "",
        url: match[2]!,
        line: Number(match[3]),
        column: Number(match[4]),
      });
      continue;
    }
    match = line.match(WEBKIT_FRAME);
    if (match) {
      frames.push({
        functionName: match[1] ?? "",
        url: match[2]!,
        line: Number(match[3]),
        column: Number(match[4]),
      });
    }
  }
  return frames;
}

/** Binary search for the nearest preceding anchor by line (then column). */
export function lookupAnchor(
  anchors: readonly AnchorEntry[],
  line: number,
  column: number,
): AnchorEntry | null {
  let lo = 0;
  let hi = anchors.length - 1;
  let best: AnchorEntry | null = null;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const a = anchors[mid]!;
    if (a.line < line || (a.line === line && a.column <= column)) {
      best = a;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return best;
}

export function assetGuidFromSourceUrl(url: string): string | null {
  const match = url.match(/^haptic:\/\/\/([^/?#]+?)(?:\.js)?$/);
  return match ? match[1]! : null;
}

/**
 * The stack here, deep enough to reach the code an object member runs for: Code's accessor, its resolver, the compiled
 * node function and its report take V8's ten frames before the authored line.
 */
export function deepStack(): string {
  const errors = Error as unknown as { stackTraceLimit?: number };
  const limit = errors.stackTraceLimit;
  if (limit !== undefined && limit < 40) errors.stackTraceLimit = 40;
  const stack = new Error().stack ?? "";
  if (limit !== undefined) errors.stackTraceLimit = limit;
  return stack;
}

export function mapStackToAnchor(
  stack: string,
  tables: ReadonlyMap<string, readonly AnchorEntry[]>,
): AnchorEntry | null {
  for (const frame of parseStackFrames(stack)) {
    const guid = assetGuidFromSourceUrl(frame.url);
    if (!guid) continue;
    const table = tables.get(guid);
    if (!table) continue;
    const hit = lookupAnchor(table, frame.line, frame.column);
    if (!hit) continue;
    if (!hit.bodyColumnMap) return hit;
    return { ...hit, bodyColumn: hit.bodyColumnMap[frame.column - 1] ?? frame.column };
  }
  return null;
}
