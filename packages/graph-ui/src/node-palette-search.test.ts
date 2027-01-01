import { describe, expect, it } from "vitest";
import { searchPaletteNodes } from "./node-palette-search";
import type { PaletteNode } from "./graph-types";

const node = (id: string, title: string, searchAliases?: string[], category = "flow"): PaletteNode =>
  ({ id, title, category, ...(searchAliases ? { searchAliases } : {}) });

const NODES: PaletteNode[] = [
  node("shift", "Shift Bits", undefined, "math"),
  node("modify", "Modify Curve", undefined, "math"),
  node("interp", "Interp to Float", undefined, "math"),
  node("branch", "Branch", ["if", "else"]),
  node("parse", "Parse Int", ["to int", "string to int"], "string"),
  node("decal", "Spawn Decal", ["footprint", "bullet hole"], "decals"),
  node("print", "Print String", ["log", "printf", "console"], "debug"),
  node("log", "Log", undefined, "debug"),
  node("gift", "Gift Box", undefined, "items"),
  // A member named with an underscore, which its nodes show as it was typed.
  node("door", "Call Open Door_2", undefined, "calls"),
  node("gate", "Set Gate2 Speed", undefined, "calls"),
  node("burn", "Blend Color Burn", ["burn"], "color"),
  node("reflect", "Reflection Vector", ["reflection vector ws"], "input"),
];
const ids = (query: string) => searchPaletteNodes(NODES, query).map((entry) => entry.id);

describe("searchPaletteNodes", () => {
  it.each([
    // A whole alias ranks above titles that merely hold the query's words.
    ["if", ["branch"]],
    ["to int", ["parse", "interp"]],
    ["string to int", ["parse"]],
    // A title still beats an alias: Log's exact title, then Print String's alias.
    ["log", ["log", "print"]],
    // Aliases match by the start of their words, never inside one: "print" is not in "footprint".
    ["print", ["print"]],
    ["bullet", ["decal"]],
    ["foot", ["decal"]],
    // A query word longer than three letters may sit inside a title word; a shorter one must start one.
    ["ift", []],
    ["hift", ["shift"]],
    // Case never matters: a title's lowercase "to" is found typed either way.
    ["Interp To Float", ["interp"]],
    ["interp to float", ["interp"]],
    // An underscore is part of a name or stands between two words.
    ["door_2", ["door"]],
    ["call door_2", ["door"]],
    ["door_2 open", ["door"]],
    ["open_door_2", ["door"]],
    ["CallOpenDoor_2", ["door"]],
    ["oor_2", ["door"]],
    ["Blend_ColorBurn", ["burn"]],
    ["blend_burn", ["burn"]],
    ["ReflectionVectorWS", ["reflect"]],
    ["_", []],
  ])("ranks %s as %j", (query, expected) => {
    expect(ids(query)).toEqual(expected);
  });
});
