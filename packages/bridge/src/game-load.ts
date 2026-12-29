import type { ControlMessage } from "./channels";

type PlayLoadControl = Extract<ControlMessage, { type: "load" }>;

/**
 * Everything a host can tell a game as it starts, each field named: what a host has none of it says so with `undefined`.
 * A field added to the `load` control is a type error in every host until it is given there, so none can start a game
 * without what the others send.
 */
export type GameLoad = { [Field in Exclude<keyof PlayLoadControl, "type">]-?: PlayLoadControl[Field] | undefined } & Pick<PlayLoadControl, "sceneAssetGuid">;

/** The `load` control that starts a game, in a worker or in the page; a field without a value is left out. */
export function gameLoadControl(load: GameLoad): PlayLoadControl {
  return { type: "load", ...Object.fromEntries(Object.entries(load).filter(([, value]) => value !== undefined)) } as PlayLoadControl;
}
