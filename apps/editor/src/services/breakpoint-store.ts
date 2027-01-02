import type { Breakpoint, BreakpointCondition, BreakpointConditionOp, BreakpointLocation } from "@haptic/bridge";
import type { GraphBreakpoints, GraphBreakpointState } from "@haptic/graph-ui";
import type { BreakpointSettings } from "../lib/breakpoint-settings";
import { KeyedListStore } from "./keyed-list-store";

/**
 * Node breakpoints: editor state per project, never stored in an asset, so setting one never makes a
 * document dirty and nothing reaches an export. A location is the session's: for a Class, the compiler's
 * Class asset path, the graph a script reports under (`event-graph`, or a function's export name) and
 * the node id; for a Behaviour Tree, the tree's guid, `behaviour-tree` and the tree node id. The session
 * and a stop speak the same terms. Each entry keeps the names it was set with: the Breakpoints
 * window lists assets that are not open. It names the asset itself as that is called now, while it is there.
 */
export type BreakpointEntry = BreakpointLocation & BreakpointSettings & {
  enabled: boolean;
  /**
   * The asset (`className` names a Class, Behaviour Tree or Animation Graph; the saved field keeps
   * its first name), graph and node names when the breakpoint was set or last seen, and the name of
   * the pin its condition reads.
   */
  label: { className: string; graphName: string; nodeTitle: string; pinName?: string };
};

/** The saved form, versioned so a later change can read older files. */
type BreakpointFile = { version: 1; breakpoints: BreakpointEntry[] };

const keyOf = ({ assetGuid, graphId, nodeId }: BreakpointLocation) => JSON.stringify([assetGuid, graphId, nodeId]);

const CONDITION_OPS = new Set<unknown>(["==", "!=", "<", "<=", ">", ">=", "isValid", "isNotValid"] satisfies BreakpointConditionOp[]);

function isCondition(value: unknown): value is BreakpointCondition {
  if (typeof value !== "object" || value === null) return false;
  const condition = value as Partial<BreakpointCondition>;
  return typeof condition.pinId === "string" && (condition.direction === "in" || condition.direction === "out") &&
    CONDITION_OPS.has(condition.op) &&
    (condition.value === undefined || ["number", "string", "boolean"].includes(typeof condition.value));
}

function isEntry(value: unknown): value is BreakpointEntry {
  if (typeof value !== "object" || value === null) return false;
  const entry = value as Partial<BreakpointEntry>;
  const label = entry.label as Partial<BreakpointEntry["label"]> | undefined;
  return typeof entry.assetGuid === "string" && typeof entry.graphId === "string" && typeof entry.nodeId === "string" &&
    typeof entry.enabled === "boolean" && typeof label === "object" && label !== null &&
    typeof label.className === "string" && typeof label.graphName === "string" && typeof label.nodeTitle === "string" &&
    (label.pinName === undefined || typeof label.pinName === "string") &&
    (entry.condition === undefined || isCondition(entry.condition)) &&
    (entry.hitCount === undefined || (Number.isInteger(entry.hitCount) && entry.hitCount >= 1));
}

/** The breakpoints in a saved file; anything unreadable is dropped. */
export function parseBreakpointFile(text: string): BreakpointEntry[] {
  try {
    const file = JSON.parse(text) as Partial<BreakpointFile>;
    return file.version === 1 && Array.isArray(file.breakpoints) ? file.breakpoints.filter(isEntry) : [];
  } catch {
    return [];
  }
}

export function serializeBreakpointFile(entries: readonly BreakpointEntry[]): string {
  const file: BreakpointFile = { version: 1, breakpoints: [...entries] };
  return `${JSON.stringify(file, null, 2)}\n`;
}

/** The project's breakpoints, in the order they were set; sessions subscribe to its changes. */
export class BreakpointStore extends KeyedListStore<BreakpointEntry> {
  constructor() {
    super(keyOf);
  }

  get(location: BreakpointLocation): BreakpointEntry | undefined {
    return this.entries.get(keyOf(location));
  }

  /** What a session checks: the enabled breakpoints, with their conditions and hit counts. */
  enabledBreakpoints(): Breakpoint[] {
    return this.list().filter((entry) => entry.enabled).map(({ condition, hitCount, ...entry }) => ({
      ...pickLocation(entry),
      ...(condition ? { condition } : {}),
      ...(hitCount !== undefined ? { hitCount } : {}),
    }));
  }

  /** Adds an enabled breakpoint, or removes the one at the location. */
  toggle(location: BreakpointLocation, label: BreakpointEntry["label"]): void {
    const key = keyOf(location);
    if (this.entries.has(key)) this.entries.delete(key);
    else this.entries.set(key, { ...pickLocation(location), enabled: true, label });
    this.publish();
  }

  setEnabled(location: BreakpointLocation, enabled: boolean): void {
    const key = keyOf(location);
    const entry = this.entries.get(key);
    if (!entry || entry.enabled === enabled) return;
    this.entries.set(key, { ...entry, enabled });
    this.publish();
  }

  /** Replaces a breakpoint's condition and hit count; `pinName` names the pin the condition reads. */
  setSettings(location: BreakpointLocation, { condition, hitCount }: BreakpointSettings, pinName?: string): void {
    const key = keyOf(location);
    const entry = this.entries.get(key);
    if (!entry) return;
    const { className, graphName, nodeTitle } = entry.label;
    this.entries.set(key, {
      ...pickLocation(entry),
      enabled: entry.enabled,
      ...(condition ? { condition } : {}),
      ...(hitCount !== undefined ? { hitCount } : {}),
      label: { className, graphName, nodeTitle, ...(condition && pinName !== undefined ? { pinName } : {}) },
    });
    this.publish();
  }

  remove(location: BreakpointLocation): void {
    if (this.entries.delete(keyOf(location))) this.publish();
  }

  setAllEnabled(enabled: boolean): void {
    let changed = false;
    for (const [key, entry] of this.entries) {
      if (entry.enabled === enabled) continue;
      this.entries.set(key, { ...entry, enabled });
      changed = true;
    }
    if (changed) this.publish();
  }

  /** A function was renamed, so its graph reports under a new name: its breakpoints follow it. */
  renameGraph(assetGuid: string, fromGraphId: string, toGraphId: string, graphName: string): void {
    this.rekey((entry) => entry.assetGuid === assetGuid && entry.graphId === fromGraphId
      ? { ...entry, graphId: toGraphId, label: { ...entry.label, graphName } }
      : entry);
  }

  /**
   * The canvas's view of one graph's breakpoints. Memoize it per graph. `edit` opens the host's
   * Edit Breakpoint dialog for a node; `canBreak` widens or narrows which nodes can have one.
   */
  graphView(
    assetGuid: string,
    graphId: string,
    labelFor: (nodeId: string) => BreakpointEntry["label"],
    { canBreak, edit }: Pick<GraphBreakpoints, "canBreak" | "edit"> = {},
  ): GraphBreakpoints {
    return {
      ...(canBreak ? { canBreak } : {}),
      ...(edit ? { edit } : {}),
      state: (nodeId): GraphBreakpointState | null => {
        const entry = this.entries.get(keyOf({ assetGuid, graphId, nodeId }));
        return entry ? (entry.enabled ? "enabled" : "disabled") : null;
      },
      subscribe: this.subscribe,
      toggle: (nodeId) => this.toggle({ assetGuid, graphId, nodeId }, labelFor(nodeId)),
      setEnabled: (nodeId, enabled) => this.setEnabled({ assetGuid, graphId, nodeId }, enabled),
    };
  }
}

function pickLocation({ assetGuid, graphId, nodeId }: BreakpointLocation): BreakpointLocation {
  return { assetGuid, graphId, nodeId };
}
