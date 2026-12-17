import { describe, expect, it } from "vitest";
import {
  matchCommandName,
  parseCommandArgs,
  tokenize,
  tokenizeCommand,
} from "./parser";
import type { CommandParameter } from "./types";

describe("tokenize", () => {
  it("splits on whitespace and keeps quoted values with spaces", () => {
    expect(tokenize(`changescene scene="my level"`)).toEqual([
      "changescene",
      "scene=my level",
    ]);
    expect(tokenize(`foo 'bar baz' qux`)).toEqual(["foo", "bar baz", "qux"]);
  });

  it("accepts name:value as a named token (same as name=value)", () => {
    expect(tokenize("slomo rate:0.25")).toEqual(["slomo", "rate=0.25"]);
  });

  it("returns an empty list for blank input", () => {
    expect(tokenize("")).toEqual([]);
    expect(tokenize("   \t  ")).toEqual([]);
  });
});

describe("parseCommandArgs", () => {
  const params: CommandParameter[] = [
    { name: "level", type: "enum", enumValues: ["low", "medium", "high"] },
    { name: "scale", type: "float", optional: true, defaultValue: 1 },
    { name: "enabled", type: "bool", optional: true },
  ];

  it("fills positional args then applies defaults for omitted optionals", () => {
    expect(parseCommandArgs(tokenizeCommand("medium"), params)).toEqual({
      ok: true,
      args: { level: "medium", scale: 1 },
    });
  });

  it("coerces bool tokens and prefers named overrides over position", () => {
    expect(
      parseCommandArgs(tokenizeCommand("high enabled=on scale=0.5"), params),
    ).toEqual({
      ok: true,
      args: { level: "high", scale: 0.5, enabled: true },
    });
    const off = parseCommandArgs(tokenizeCommand("low enabled:no"), params);
    expect(off.ok).toBe(true);
    if (off.ok) expect(off.args.enabled).toBe(false);
  });

  it("rejects bad int/float/bool/enum values without throwing", () => {
    expect(
      parseCommandArgs(tokenizeCommand("nope"), [
        { name: "fps", type: "int" },
      ]),
    ).toEqual({
      ok: false,
      output: 'parameter "fps" expects int, got "nope"',
    });
    expect(
      parseCommandArgs(tokenizeCommand("NaN"), [{ name: "rate", type: "float" }]),
    ).toEqual({
      ok: false,
      output: 'parameter "rate" expects float, got "NaN"',
    });
    expect(
      parseCommandArgs(tokenizeCommand("maybe"), [{ name: "flag", type: "bool" }]),
    ).toEqual({
      ok: false,
      output: 'parameter "flag" expects bool, got "maybe"',
    });
    expect(
      parseCommandArgs(tokenizeCommand("ultra"), [
        { name: "level", type: "enum", enumValues: ["low", "high"] },
      ]),
    ).toEqual({
      ok: false,
      output: 'parameter "level" expects one of low, high, got "ultra"',
    });
    expect(
      parseCommandArgs(tokenizeCommand('rate=""'), [{ name: "rate", type: "float" }]),
    ).toEqual({
      ok: false,
      output: 'parameter "rate" expects float, got ""',
    });
  });

  it("keeps quoted text positional and rejects names no parameter declares", () => {
    const query: CommandParameter[] = [{ name: "query", type: "string" }];
    expect(parseCommandArgs(tokenizeCommand('"boss=final"'), query)).toEqual({
      ok: true,
      args: { query: "boss=final" },
    });
    expect(parseCommandArgs(tokenizeCommand("lighting:high"), params)).toEqual({
      ok: false,
      output: 'unknown parameter "lighting"',
    });
  });

  it("gives a rest parameter every remaining positional token", () => {
    const name: CommandParameter[] = [
      { name: "name", type: "string", optional: true, rest: true },
    ];
    expect(parseCommandArgs(tokenizeCommand("stat  unit"), name)).toEqual({
      ok: true,
      args: { name: "stat unit" },
    });
  });

  it("refuses arguments no parameter takes, and says to quote a name with spaces", () => {
    const rate: CommandParameter[] = [{ name: "rate", type: "float", optional: true }];
    expect(parseCommandArgs(tokenizeCommand("0.5 2"), rate)).toEqual({ ok: false, output: 'unexpected argument "2"' });
    expect(parseCommandArgs(tokenizeCommand("now"), [])).toEqual({ ok: false, output: 'unexpected argument "now"' });
    const query: CommandParameter[] = [{ name: "query", type: "string" }];
    expect(parseCommandArgs(tokenizeCommand("Hero Big Ship"), query)).toEqual({
      ok: false,
      output: 'unexpected argument "Big"; put a name with spaces in quotes: "Hero Big Ship"',
    });
    expect(parseCommandArgs(tokenizeCommand('"Hero Big Ship"'), query)).toEqual({ ok: true, args: { query: "Hero Big Ship" } });
  });

  it("takes a keyword a parameter accepts besides its type", () => {
    const fps: CommandParameter[] = [{ name: "fps", type: "int", optional: true, keywords: ["reset"] }];
    expect(parseCommandArgs(tokenizeCommand("RESET"), fps)).toEqual({ ok: true, args: { fps: "reset" } });
    expect(parseCommandArgs(tokenizeCommand("30"), fps)).toEqual({ ok: true, args: { fps: 30 } });
    expect(parseCommandArgs(tokenizeCommand("fast"), fps)).toEqual({ ok: false, output: 'parameter "fps" expects int or reset, got "fast"' });
  });

  it("requires missing non-optional parameters", () => {
    expect(parseCommandArgs(tokenizeCommand(""), [{ name: "scene", type: "string" }])).toEqual({
      ok: false,
      output: 'parameter "scene" is required',
    });
  });
});

describe("matchCommandName", () => {
  const known = new Set(["stat unit", "stat memory", "snapshot start", "quit"]);

  it("matches the longest multi-word command name", () => {
    expect(matchCommandName(["stat", "unit", "1"], known)).toEqual({
      name: "stat unit",
      rest: ["1"],
    });
    expect(matchCommandName(["snapshot", "start"], known)).toEqual({
      name: "snapshot start",
      rest: [],
    });
  });

  it("falls back to the first token when nothing matches", () => {
    expect(matchCommandName(["unknown", "arg"], known)).toEqual({
      name: "unknown",
      rest: ["arg"],
    });
    expect(matchCommandName([], known)).toEqual({ name: "", rest: [] });
  });
});
