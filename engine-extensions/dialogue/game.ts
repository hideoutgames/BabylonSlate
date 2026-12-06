// Dialogue's game library (`extensions.dialogue` in Execute Script). The Dialogue graph's nodes call the functions
// below; the game shows each line and choice by subscribing with onPresent, then calls advance() or choose(id).
import { assets, graphs } from "haptic:extension";

/** A Speaker asset's values as the game shows them. */
export interface Speaker {
  name: string;
  /** RGBA, each 0 to 1. */
  color: [number, number, number, number];
}

export interface DialogueChoice {
  /** The choice's id: pass it to choose(). */
  id: string;
  text: string;
}

/** What the game shows: a line to advance past, choices to pick from, or the end of the conversation. */
export type Presentation =
  | { kind: "line"; dialogue: string; speaker: Speaker | null; text: string }
  | { kind: "choice"; dialogue: string; prompt: string; choices: DialogueChoice[] }
  | { kind: "end"; dialogue: string };

type Listener = (presentation: Presentation) => void;

interface NodeCall {
  fields: Record<string, unknown>;
  asset: { guid: string; name: string };
}

const listeners = new Set<Listener>();
const flags = new Map<string, boolean>();
/** The line or choice waiting for the player; one at a time. */
let waiting: { kind: "line"; resume(): void } | { kind: "choice"; choices: DialogueChoice[]; resume(exec: string): void } | null = null;

/**
 * Calls `listener` with every line, choice and end the running Dialogue presents. Returns a function that stops it.
 * While nothing listens, lines and choices are written to the console and the first choice is taken, so a
 * conversation never waits for a player who cannot see it.
 */
export function onPresent(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Moves past the line on screen. False when no line is waiting. */
export function advance(): boolean {
  if (waiting?.kind !== "line") return false;
  const { resume } = waiting;
  waiting = null;
  resume();
  return true;
}

/** Picks the choice with this id. False when no choice is waiting or none has the id. */
export function choose(id: string): boolean {
  if (waiting?.kind !== "choice" || !waiting.choices.some((choice) => choice.id === id)) return false;
  const { resume } = waiting;
  waiting = null;
  resume(`choices.${id}`);
  return true;
}

/** A flag Set Flag stored; false until one sets it. */
export function getFlag(flag: string): boolean {
  return flags.get(flag) ?? false;
}

/** The Dialogue named `name`, or null. */
function findDialogue(name: string) {
  return assets.list("dialogue").find((asset) => asset.name === name) ?? null;
}

/** Plays the Dialogue with this name until its End; resolves to false when no Dialogue has the name. */
export async function startDialogue(name: string): Promise<boolean> {
  const dialogue = findDialogue(name);
  if (!dialogue) return false;
  await graphs.run(dialogue);
  return true;
}

function present(presentation: Presentation): boolean {
  for (const listener of [...listeners]) listener(presentation);
  return listeners.size > 0;
}

function speakerOf(guid: unknown): Speaker | null {
  const asset = typeof guid === "string" ? assets.get(guid) : null;
  if (!asset) return null;
  const { name, color } = asset.values as { name: string; color: Speaker["color"] };
  return { name, color: [...color] as Speaker["color"] };
}

// Graph nodes: each receives the node's fields and returns nothing, an exec output id, or a promise of one.

export function say({ fields, asset }: NodeCall): Promise<void> {
  const speaker = speakerOf(fields.speaker);
  const text = String(fields.text ?? "");
  return new Promise((resume) => {
    waiting = { kind: "line", resume };
    if (!present({ kind: "line", dialogue: asset.name, speaker, text })) {
      console.log(`${speaker ? `${speaker.name}: ` : ""}${text}`);
      advance();
    }
  });
}

export function choice({ fields, asset }: NodeCall): Promise<string> {
  const choices = (fields.choices as DialogueChoice[]).map(({ id, text }) => ({ id, text }));
  const prompt = String(fields.prompt ?? "");
  return new Promise((resume) => {
    waiting = { kind: "choice", choices, resume };
    if (!present({ kind: "choice", dialogue: asset.name, prompt, choices })) {
      console.log(`${prompt ? `${prompt} ` : ""}[${choices.map((entry) => entry.text).join(" | ")}] -> ${choices[0]!.text}`);
      choose(choices[0]!.id);
    }
  });
}

export function setFlag({ fields }: NodeCall): void {
  flags.set(String(fields.flag), fields.value === true);
}

export function branchOnFlag({ fields }: NodeCall): "true" | "false" {
  return getFlag(String(fields.flag)) ? "true" : "false";
}

export function end({ asset }: NodeCall): void {
  waiting = null;
  present({ kind: "end", dialogue: asset.name });
}
