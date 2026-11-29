import { describe, expect, it } from "vitest";
import { compileGraph, pin, validateGraphs, EXEC, FLOAT, type GraphNode, type LogicGraph, type NodeRegistry } from "@haptic/scripting";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import { loadTypeScriptStripper, typeScriptStripperFor } from "./typescript-strip";

const strip = await loadTypeScriptStripper();

describe("loadTypeScriptStripper", () => {
  it.each([
    ["an annotation and an `as` assertion", "const n: number = 1;\nreturn n as number;", "const n = 1;\nreturn n ;"],
    ["an interface, non-null and satisfies", "interface P { x: number }\nconst p = { x: 1 } as P;\nreturn p!.x satisfies number;",
      "\nconst p = { x: 1 } ;\nreturn p.x ;"],
    ["a generic function and a type alias", "type List<T> = T[];\nfunction first<T>(items: List<T>): T { return items[0]!; }\nreturn first<number>([3]);",
      "\nfunction first(items) { return items[0]; }\nreturn first([3]);"],
    ["an enum, which becomes JavaScript on its own line", "enum Mode { A, B = 5 }\nreturn Mode.B;",
      "var Mode; (function (Mode) { const A = 0; Mode[Mode[\"A\"] = A] = \"A\"; const B = 5; Mode[Mode[\"B\"] = B] = \"B\"; })(Mode || (Mode = {}));\nreturn Mode.B;"],
    ["an angle-bracket assertion", "const v = <number>ctx.value;", "const v = ctx.value;"],
    ["plain JavaScript, left as written", "let a = ctx.x?.y ?? 2;\nreturn a ** 2;", "let a = ctx.x?.y ?? 2;\nreturn a ** 2;"],
    ["top-level return, await and yield, which a body may hold", "await ctx.wait(1);\nyield 3;\nreturn;", "await ctx.wait(1);\nyield 3;\nreturn;"],
    ["an empty body", "", ""],
  ])("strips %s", (_label, source, code) => {
    expect(strip(source)).toEqual({ code });
  });

  it("keeps every line where the author wrote it", () => {
    const source = "interface P {\n  x: number;\n  y: number;\n}\nconst p: P = { x: 1, y: 2 };\nthrow new Error(String(p.x));";
    const result = strip(source);
    if (!("code" in result)) throw new Error("expected code");
    const lines = result.code.split("\n");
    expect(lines).toHaveLength(6);
    expect(lines[4]).toBe("const p = { x: 1, y: 2 };");
    expect(lines[5]).toBe("throw new Error(String(p.x));");
  });

  it.each([
    ["an error on a later line", "const a = 1;\nconst b: = 2;", { line: 2, column: 10 }],
    ["an error on the first line", "let x = (1 +;", { line: 1, column: 13 }],
    ["an unclosed block, reported on the body's last line", "if (true) {\n  ctx.log(1);", { line: 2 }],
  ])("reports %s at its body line", (_label, source, position) => {
    const result = strip(source);
    expect(result).toMatchObject({ error: position });
    expect("error" in result && result.error.message).toMatch(/^Unexpected token/);
  });
});

describe("typeScriptStripperFor", () => {
  const node = (body: unknown) => ({ id: "n", type: "debug.executeTypeScript", position: { x: 0, y: 0 }, data: { body } });

  it("loads the transform only for documents holding an Execute TypeScript body", async () => {
    expect(await typeScriptStripperFor([{ nodes: [node("")], edges: [] }, { nodes: [{ id: "b", type: "flow.branch", data: {} }] }])).toBeUndefined();
    expect(await typeScriptStripperFor([{ nodes: [node("const n: number = 1;")], edges: [] }])).toBe(strip);
  });
});

function graphNode(registry: NodeRegistry, id: string, typeId: string, properties: Record<string, unknown> = {}): GraphNode {
  const def = registry.get(typeId);
  return { id, typeId, position: { x: 0, y: 0 }, pins: def ? def.pins(properties) : [pin("execOut", "then", "out", EXEC)], properties };
}

const edge = (id: string, sourceNodeId: string, sourcePinId: string, targetNodeId: string, targetPinId: string) =>
  ({ id, sourceNodeId, sourcePinId, targetNodeId, targetPinId });

function typeScriptGraph(registry: NodeRegistry, body: string, async = false): LogicGraph {
  return {
    id: "g",
    kind: "event",
    nodes: [
      graphNode(registry, "entry", "flow.entry"),
      graphNode(registry, "ts", "debug.executeTypeScript", {
        inputs: [{ name: "value", type: FLOAT }],
        outputs: [{ name: "result", type: FLOAT }],
        "default:in_value": 4,
        async,
        body,
      }),
      graphNode(registry, "log", "debug.log"),
    ],
    edges: [
      edge("e1", "entry", "execOut", "ts", "execIn"),
      edge("e2", "ts", "execOut", "log", "execIn"),
      edge("e3", "ts", "out_result", "log", "message"),
    ],
  };
}

async function runModule(source: string): Promise<unknown[]> {
  const body = source.replace(/export\s+(async\s+)?function\s+/g, "$1function ");
  const run = new Function(`${body}\nreturn run;`)() as (ctx: unknown) => unknown;
  const logged: unknown[] = [];
  await run({
    formatValue: (value: unknown) => value,
    log: (_severity: string, _category: string, value: unknown) => logged.push(value),
  });
  return logged;
}

const TYPED_BODY = [
  "interface Scaled { factor: number }",
  "const scale: Scaled = { factor: 3 } as Scaled;",
  "result = (value as number) * scale.factor;",
].join("\n");

describe("compiling Execute TypeScript with the stripper", () => {
  const registry = createDefaultNodeRegistry();

  it.each([false, true])("runs a body with an annotation, an interface and `as` (async=%s)", async (async) => {
    const body = async ? `await Promise.resolve();\n${TYPED_BODY}` : TYPED_BODY;
    const compiled = compileGraph(typeScriptGraph(registry, body, async), { assetGuid: "a", registry, transformScriptBody: strip });
    expect(compiled.source).not.toContain("interface Scaled");
    expect(await runModule(compiled.source)).toEqual([12]);
  });

  it("runs a plain JavaScript body the same with and without the stripper", async () => {
    const graph = typeScriptGraph(registry, "result = value + 1;");
    const plain = compileGraph(graph, { assetGuid: "a", registry });
    const stripped = compileGraph(graph, { assetGuid: "a", registry, transformScriptBody: strip });
    expect(stripped.source).toBe(plain.source);
    expect(await runModule(stripped.source)).toEqual([5]);
  });

  it("maps a runtime error in a stripped body to the body line the author wrote it on", async () => {
    const body = "interface P {\n  x: number;\n}\nconst p = { x: value } as P;\nthrow new Error(`boom ${p.x}`);";
    const compiled = compileGraph(typeScriptGraph(registry, body), { assetGuid: "a", registry, transformScriptBody: strip });
    const line = compiled.source.split("\n").findIndex((text) => text.includes("throw new Error(`boom")) + 1;
    expect(compiled.anchors.find((anchor) => anchor.line === line)).toMatchObject({ nodeId: "ts", bodyLine: 5 });
    await expect(runModule(compiled.source)).rejects.toThrow("boom 4");
  });

  it("validates a TypeScript body after stripping and reports its syntax error on the authored line", () => {
    const parseErrors = (body: string, withStripper: boolean) =>
      validateGraphs([typeScriptGraph(registry, body)], { assetGuid: "a" }, { registry, ...(withStripper ? { transformScriptBody: strip } : {}) })
        .filter((d) => d.code === "ts.parse")
        .map(({ bodyLine, bodyColumn }) => ({ bodyLine, bodyColumn }));
    expect(parseErrors(TYPED_BODY, true)).toEqual([]);
    expect(parseErrors(TYPED_BODY, false)).toHaveLength(1);
    expect(parseErrors("const a: number = 1;\nconst b = 2;\nresult = a +* b;", true)).toEqual([{ bodyLine: 3, bodyColumn: 13 }]);
  });
});
