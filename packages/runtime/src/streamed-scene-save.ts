import { newGuid } from "@haptic/core";
import { record, validSavedActor } from "./actor-state";

/** A streamed Scene with Persistent State as a save holds it. */
export interface SavedStreamedScene {
  /** Its Scene Streaming actor. */
  actor: string;
  scene: string;
  /** The Scene Streaming actor whose Scene holds `actor`, when one does. */
  outer: string | null;
  /** It was loaded, so Load Game loads it again. */
  loaded: boolean;
  /** A script had chosen this Scene for the actor, which has another one in its own Scene. */
  chosen: boolean;
  /** A script had turned Persistent State on, which the actor has off in its own Scene. */
  turnedOn: boolean;
  /** What is kept of it (`KeptScene`), as text; null when it is as its document says. */
  head: string | null;
  rows: string[];
}

function parsed(text: string): unknown {
  try { return JSON.parse(text); } catch { return undefined; }
}
const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every((entry) => typeof entry === "string");

export function validStreamedScenes(value: unknown): value is SavedStreamedScene[] {
  return Array.isArray(value) && value.every((scene: unknown) => {
    if (!record(scene) || typeof scene.actor !== "string" || typeof scene.scene !== "string" || (scene.outer !== null && typeof scene.outer !== "string") ||
      typeof scene.loaded !== "boolean" || typeof scene.chosen !== "boolean" || typeof scene.turnedOn !== "boolean" || !strings(scene.rows)) return false;
    if (scene.head === null) return scene.rows.length === 0;
    const head = typeof scene.head === "string" ? parsed(scene.head) : undefined;
    return record(head) && strings(head.destroyed) && strings(head.classes) && record(head.script) && scene.rows.every((row) => validSavedActor(parsed(row)));
  });
}

function rewrite(scenes: readonly SavedStreamedScene[], text: (value: string) => string): SavedStreamedScene[] {
  return scenes.map((scene) => ({ ...scene, actor: text(scene.actor), outer: scene.outer === null ? null : text(scene.outer), head: scene.head === null ? null : text(scene.head), rows: scene.rows.map(text) }));
}

/** An id that the running game counted: another actor has it in the next session. */
const COUNTED = "rt-\\d+";
/** The actor of a row of kept text that a script had spawned (`KeptActor.id`). */
const SPAWNED = new RegExp(`^\\{"id":"spawned:(${COUNTED})"`);

/**
 * The kept text names actors by their ids in the running game, which a spawned one does not have for good. So a save has
 * a mark in place of it: the number of its identity in `names`. `identities` are those of the main Scene's actors; one
 * that was spawned in a streamed Scene gets an identity here. Any other spawned actor is in no save, so nothing names it.
 */
export function renameActors(scenes: readonly SavedStreamedScene[], identities: ReadonlyMap<string, string>): { streamedScenes: SavedStreamedScene[]; names: string[] } {
  const names: string[] = [], marks = new Map<string, string>(), ids = new Map(identities);
  for (const { rows } of scenes) for (const row of rows) {
    const spawned = SPAWNED.exec(row)?.[1];
    if (spawned) ids.set(spawned, `spawn:${newGuid()}`);
  }
  const known = [...identities.keys()].map((id) => id.replace(/[^\w]/g, "\\$&"));
  const pattern = new RegExp(`(world:)?(?<![\\w-])(${[...known, COUNTED].join("|")})(?![\\w-])`, "g");
  return { streamedScenes: rewrite(scenes, (text) => text.replace(pattern, (found, world: string | undefined, id: string) => {
    const identity = ids.get(id);
    if (identity === undefined) return world ? `${world}gone` : found;
    let mark = marks.get(id);
    if (!mark) marks.set(id, mark = `saved-actor:${names.push(identity) - 1};`);
    return `${world ?? ""}${mark}`;
  })), names };
}

/** The same Scenes with the ids that those actors have now. */
export function restoreNames(scenes: readonly SavedStreamedScene[], ids: readonly string[]): SavedStreamedScene[] {
  return ids.length ? rewrite(scenes, (value) => value.replace(/saved-actor:(\d+);/g, (mark, index: string) => ids[Number(index)] ?? mark)) : [...scenes];
}
