import { classVariableNameOf } from "@haptic/core";
import type { DebugInspectSnapshot } from "@haptic/object-model";

/** Console display of one coordinate: four decimals, with float noise and -0 shown as 0. */
function formatCoordinate(value: number): string {
  if (!Number.isFinite(value)) return String(value);
  const rounded = Math.round(value * 1e4) / 1e4;
  return rounded === 0 ? "0" : String(rounded);
}

function formatPosition(position: readonly number[], separator: string): string {
  return position.map(formatCoordinate).join(separator);
}

export function formatDumpActors(snapshot: DebugInspectSnapshot): string {
  const actors = snapshot.nodes.filter((node) => node.kind === "actor");
  if (actors.length === 0) return "(no actors)";
  return actors
    .map((actor) => {
      const position = actor.transform?.position ?? [0, 0, 0];
      return `${actor.label} ${actor.classId} ${actor.id} ${formatPosition(position, ",")}`;
    })
    .join("\n");
}

/**
 * The `inspect` text for the snapshot node `id` (an actor's GUID, or another object the Play Inspector selects), or
 * undefined when the snapshot has no such node.
 */
export function formatInspectActor(
  snapshot: DebugInspectSnapshot,
  id: string,
): string | undefined {
  const node = snapshot.nodes.find((candidate) => candidate.id === id);
  if (!node) return undefined;
  const position = node.transform?.position;
  const lines = [`${node.label} ${node.classId} ${node.id}`];
  if (position) lines.push(`  position ${formatPosition(position, ", ")}`);
  const keys = Object.keys(node.variables).sort();
  for (const key of keys) {
    lines.push(`  ${classVariableNameOf(key) ?? key}=${JSON.stringify(node.variables[key])}`);
  }
  return lines.join("\n");
}

export function applyInspectSelectionToConsoleLine(
  line: string,
  selection: string | null | undefined,
): string {
  if (!selection?.trim()) return line;
  if (line.trim().toLowerCase() !== "inspect") return line;
  return `inspect ${selection.trim()}`;
}
