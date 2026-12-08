// Dialogue's game library. A Dialogue Player object runs one Dialogue at a time; all state is per player.
import { assets, graphs, objects } from "haptic:extension";

type State = "Idle" | "Line" | "Choice" | "Event" | "Finished";
interface Color { x: number; y: number; z: number; w: number }
interface Speaker { name: string; color: Color }
interface Option { id: string; text: string }
/** One Start of a player: the graph run's `context`, and the signal that stops it. */
interface Run { self: object; cancel: { aborted: boolean } }
interface Player {
  state: State;
  run: Run | null;
  text: string;
  speaker: Speaker;
  options: Option[];
  flags: Map<string, boolean>;
  /** Continues the waiting node: from its exec output when one is named. */
  resume: ((exec?: string) => void) | null;
}
/** What a Dialogue graph node's function receives. */
interface NodeCall { fields: Record<string, unknown>; context: unknown }

const NO_SPEAKER: Speaker = { name: "", color: { x: 1, y: 1, z: 1, w: 1 } };
const players = new WeakMap<object, Player>();

function playerOf(self: object): Player {
  let player = players.get(self);
  if (!player) {
    player = { state: "Idle", run: null, text: "", speaker: NO_SPEAKER, options: [], flags: new Map(), resume: null };
    players.set(self, player);
  }
  return player;
}

function setState(self: object, player: Player, state: State): void {
  if (player.state === state) return;
  player.state = state;
  objects.fire(self, "onStateChanged", { state });
}

function show(player: Player, text: string, speaker: Speaker, options: Option[]): void {
  player.text = text;
  player.speaker = speaker;
  player.options = options;
}

/** Ends the player's run: Finished when it reached its end, Idle when it was stopped. */
function finish(self: object, player: Player, completed: boolean): void {
  const run = player.run;
  if (!run) return;
  run.cancel.aborted = true;
  player.run = null;
  const resume = player.resume;
  player.resume = null;
  show(player, "", NO_SPEAKER, []);
  setState(self, player, completed ? "Finished" : "Idle");
  objects.fire(self, "onDialogueFinished", { completed });
  // Lets a stopped run unwind; the driver ends it at its next step.
  resume?.();
}

function speakerOf(guid: unknown): Speaker {
  const asset = typeof guid === "string" ? assets.get(guid) : null;
  if (!asset) return NO_SPEAKER;
  const { name, color } = asset.values as { name: string; color: [number, number, number, number] };
  return { name, color: { x: color[0], y: color[1], z: color[2], w: color[3] } };
}

function running(call: NodeCall): { self: object; player: Player } {
  const { self } = call.context as Run;
  return { self, player: playerOf(self) };
}

// Dialogue Player functions: the instance first, then the node's inputs.

/** Starts the player's Dialogue, stopping the run in progress first. */
export function startDialogue(self: object): boolean {
  const guid = objects.require(self, "dialogue") as string;
  if (!graphs.has(guid)) throw new Error("Dialogue Player: Dialogue does not name a Dialogue asset.");
  const player = playerOf(self);
  finish(self, player, false);
  const run: Run = { self, cancel: { aborted: false } };
  player.run = run;
  objects.fire(self, "onDialogueStarted");
  graphs.run(guid, { context: run, signal: run.cancel }).then(
    () => {
      if (player.run === run) finish(self, player, true);
    },
    (error: unknown) => {
      console.error(error);
      if (player.run === run) finish(self, player, false);
    },
  );
  return true;
}

export function stopDialogue(self: object): void {
  const player = players.get(self);
  if (player) finish(self, player, false);
}

/** Moves past the line, or the waiting Trigger Event. False when neither is waiting. */
export function advance(self: object): boolean {
  const player = players.get(self);
  if (!player?.resume || (player.state !== "Line" && player.state !== "Event")) return false;
  const { resume } = player;
  player.resume = null;
  resume();
  return true;
}

/** Picks the option at `index` of the waiting choice. False when no choice waits or the index is out of range. */
export function chooseOption(self: object, index: number): boolean {
  const player = players.get(self);
  const option = player?.state === "Choice" ? player.options[index] : undefined;
  if (!player?.resume || !option) return false;
  const { resume } = player;
  player.resume = null;
  resume(`choices.${option.id}`);
  return true;
}

export function setFlagOn(self: object, flag: string, value: boolean): void {
  playerOf(self).flags.set(flag, value === true);
}

export function getFlag(self: object, flag: string): boolean {
  return players.get(self)?.flags.get(flag) ?? false;
}

export function getCurrentText(self: object): string {
  return players.get(self)?.text ?? "";
}

export function getCurrentSpeaker(self: object): Speaker {
  const { name, color } = players.get(self)?.speaker ?? NO_SPEAKER;
  return { name, color: { ...color } };
}

export function getCurrentOptions(self: object): string[] {
  return (players.get(self)?.options ?? []).map((option) => option.text);
}

export function getDialogueState(self: object): State {
  return players.get(self)?.state ?? "Idle";
}

export function isRunning(self: object): boolean {
  return players.get(self)?.run != null;
}

// Dialogue graph nodes: each receives the node's fields and the run as `context`.

export function say(call: NodeCall): Promise<void> {
  const { self, player } = running(call);
  return new Promise((resolve) => {
    player.resume = () => resolve();
    show(player, String(call.fields.text ?? ""), speakerOf(call.fields.speaker), []);
    setState(self, player, "Line");
    objects.fire(self, "onLine", { speaker: player.speaker.name, text: player.text });
  });
}

export function choice(call: NodeCall): Promise<string | undefined> {
  const { self, player } = running(call);
  const options = (call.fields.choices as Option[]).map(({ id, text }) => ({ id, text }));
  return new Promise((resolve) => {
    player.resume = resolve;
    show(player, String(call.fields.prompt ?? ""), NO_SPEAKER, options);
    setState(self, player, "Choice");
    objects.fire(self, "onChoice", { prompt: player.text, options: options.map((option) => option.text) });
  });
}

/** Fires On Event; with Wait on, the run waits for Advance. */
export function triggerEvent(call: NodeCall): void | Promise<void> {
  const { self, player } = running(call);
  const values = { eventName: String(call.fields.eventName ?? ""), payload: String(call.fields.payload ?? "") };
  if (call.fields.wait !== true) return objects.fire(self, "onEvent", values);
  return new Promise((resolve) => {
    player.resume = () => resolve();
    show(player, "", NO_SPEAKER, []);
    setState(self, player, "Event");
    objects.fire(self, "onEvent", values);
  });
}

export function setFlag(call: NodeCall): void {
  running(call).player.flags.set(String(call.fields.flag), call.fields.value === true);
}

export function branchOnFlag(call: NodeCall): "true" | "false" {
  return running(call).player.flags.get(String(call.fields.flag)) ? "true" : "false";
}

export function end(): void {}
