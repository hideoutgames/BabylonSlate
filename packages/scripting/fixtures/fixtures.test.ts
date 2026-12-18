import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  NodeRegistry,
  validateGraphs,
  type LogicGraph,
  type TypeContext,
} from "../src/index";

const dir = dirname(fileURLToPath(import.meta.url));

/**
 * Each `<code>.json` is a broken graph plus the context its rule needs; `<code>.<case>.json` is another case of the
 * same code, which names it in `code`.
 */
type Fixture = LogicGraph & {
  /** The code, for a `<code>.<case>.json` fixture. */
  code?: string;
  /** TypeContext fields; set-valued ones are stored as arrays. */
  context?: Omit<TypeContext, "assetGuid" | "knownGuids" | "knownClassIds" | "parentEventIds"> & {
    knownGuids?: string[];
    knownClassIds?: string[];
    parentEventIds?: string[];
  };
  /** Node types the registry marks pure (pure-evaluation dependencies). */
  pureTypeIds?: string[];
  /** The message the first diagnostic of the fixture's code shows, as the Compiler Results row reads it. */
  message?: string;
  /** That diagnostic's severity, where the code is reported at more than one. */
  severity?: "error" | "warning";
};

const FIXTURES = readdirSync(dir)
  .filter((name) => name.endsWith(".json"))
  .map((name) => name.slice(0, -".json".length));

describe("validator diagnostic fixtures", () => {
  it.each(FIXTURES)("%s", (name) => {
    const fixture = JSON.parse(
      readFileSync(join(dir, `${name}.json`), "utf8"),
    ) as Fixture;
    const { code = name, context = {}, pureTypeIds = [], message, severity, ...graph } = fixture;
    const registry = new NodeRegistry();
    for (const id of pureTypeIds) {
      registry.register({ id, title: id, category: "fixture", pure: true, pins: () => [], codegen: () => undefined });
    }
    const { knownGuids, knownClassIds, parentEventIds, ...rest } = context;
    const ctx: TypeContext = {
      ...rest,
      assetGuid: "fixture",
      ...(knownGuids ? { knownGuids: new Set(knownGuids) } : {}),
      ...(knownClassIds ? { knownClassIds: new Set(knownClassIds) } : {}),
      ...(parentEventIds ? { parentEventIds: new Set(parentEventIds) } : {}),
    };
    const diags = validateGraphs([graph], ctx, { registry });
    expect(diags.map((entry) => entry.code)).toContain(code);
    if (message !== undefined) expect(diags.find((entry) => entry.code === code)?.message).toBe(message);
    if (severity !== undefined) expect(diags.find((entry) => entry.code === code)?.severity).toBe(severity);
  });
});
