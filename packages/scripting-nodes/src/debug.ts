import { EXECUTE_SCRIPT_NODE_TYPE, executeScriptBodyText, hasExecuteScriptBody } from "@haptic/core";
import { hoistCowHelpers, shareIfContainerType } from "./cow-helpers";
import {
  type CodegenContext,
  isCopiedByValue,
  anyInputText,
  ASSERT_EQUAL_NODE_TYPE,
  tagTextFunction,
  pin,
  type NodeDefinition,
  EXEC,
  STRING,
  FLOAT,
  COLOR,
  BOXED_WILDCARD,
  BOOL,
  RESOLVING_WILDCARD,
  objectRef,
  type PinType,
} from "@haptic/scripting";
import { liveReferenceCall } from "./live-reference";
import { missingValue } from "./type-default";

const RESERVED = new Set([
  "break",
  "case",
  "catch",
  "class",
  "const",
  "continue",
  "debugger",
  "default",
  "delete",
  "do",
  "else",
  "export",
  "extends",
  "finally",
  "for",
  "function",
  "if",
  "import",
  "in",
  "instanceof",
  "let",
  "new",
  "return",
  "super",
  "switch",
  "this",
  "throw",
  "try",
  "typeof",
  "var",
  "void",
  "while",
  "with",
  "yield",
  "enum",
  "await",
  // Reserved in strict-mode code, which compiled modules are.
  "implements",
  "interface",
  "package",
  "private",
  "protected",
  "public",
  "static",
  // Literals and strict-mode restricted bindings.
  "null",
  "true",
  "false",
  "eval",
  "arguments",
  "ctx",
  // Gameplay Extension libraries, in scope for every body.
  "extensions",
]);

/**
 * True when `name` can be an Execute Script parameter or output `let`
 * in the generated strict-mode function.
 */
function isValidJsIdentifier(name: string): boolean {
  return /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name) && !RESERVED.has(name);
}

/**
 * The first input or output name the generated function cannot declare:
 * an invalid identifier, or a name used twice across inputs and outputs.
 */
export function executeScriptNameError(
  names: readonly string[],
): string | undefined {
  const seen = new Set<string>();
  for (const name of names) {
    if (!isValidJsIdentifier(name)) return `Invalid pin name: ${name}`;
    if (seen.has(name)) return `Duplicate pin name: ${name}`;
    seen.add(name);
  }
  return undefined;
}

type PinRow = { name: string; type: PinType };

function readPinRows(
  properties: Record<string, unknown>,
  key: string,
): PinRow[] {
  const raw = properties[key];
  if (!Array.isArray(raw)) return [];
  return raw
    .map((row) => {
      if (!row || typeof row !== "object") return null;
      const r = row as { name?: unknown; type?: unknown };
      if (typeof r.name !== "string") return null;
      return { name: r.name, type: (r.type as PinType) ?? STRING };
    })
    .filter((x): x is PinRow => x !== null);
}

const PRINT_COLOR_DEFAULT = { x: 1, y: 1, z: 1, w: 1 };

function printHudPins(
  valuePin: ReturnType<typeof pin>,
): ReturnType<typeof pin>[] {
  return [
    pin("execIn", "exec", "in", EXEC),
    pin("execOut", "then", "out", EXEC),
    valuePin,
    pin("key", "Key", "in", STRING, "data", true, ""),
    pin("duration", "Duration", "in", FLOAT, "data", true, 2),
    pin("color", "Color", "in", COLOR, "data", true, PRINT_COLOR_DEFAULT),
  ];
}

/** The reference of the Class or local variable, or the by-reference input, wired to `pinId`; a component's property is the engine's to hold. */
function wiredVariable(ctx: CodegenContext, pinId: string): string | undefined {
  const wire = ctx.graph.edges.find((edge) => edge.targetNodeId === ctx.node.id && edge.targetPinId === pinId);
  const source = wire && ctx.graph.nodes.find((node) => node.id === wire.sourceNodeId);
  const reference = source && !source.properties.propertyKey ? ctx.reference?.(pinId) : undefined;
  return reference === "null" ? undefined : reference;
}

export const debugNodes: NodeDefinition[] = [
  {
    id: "debug.assert",
    title: "Assert",
    category: "debug",
    developmentOnlyByDefault: true,
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
      pin("condition", "Condition", "in", BOOL),
      pin("message", "Message", "in", STRING, "data", true, ""),
    ],
    codegen: (ctx) => {
      ctx.emit(`if (!(${ctx.input("condition")})) ctx.assertFailed(${ctx.input("message")});`);
    },
  },
  {
    id: ASSERT_EQUAL_NODE_TYPE,
    title: "Assert Equal",
    category: "debug",
    developmentOnlyByDefault: true,
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
      pin("actual", "Actual", "in", RESOLVING_WILDCARD),
      pin("expected", "Expected", "in", RESOLVING_WILDCARD),
      pin("message", "Message", "in", STRING, "data", true, ""),
    ],
    codegen: (ctx) => {
      // A report writes a tag's path, as Print does.
      const text = tagTextFunction(ctx.inputType?.("actual") ?? ctx.inputType?.("expected"), ctx.hoist);
      ctx.emit(`ctx.assertEqual(${ctx.input("actual")}, ${ctx.input("expected")}, ${ctx.input("message")}${text ? `, ${text}` : ""});`);
    },
  },
  {
    id: "debug.assertIsValid",
    title: "Assert Is Valid",
    category: "debug",
    developmentOnlyByDefault: true,
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
      pin("object", "Object", "in", objectRef("Object")),
      pin("message", "Message", "in", STRING, "data", true, ""),
    ],
    codegen: (ctx) => {
      ctx.emit(`if (!${liveReferenceCall(ctx, ctx.input("object"))}) ctx.assertFailed(${ctx.input("message")}, "the object is not valid");`);
    },
  },
  {
    id: "debug.log",
    title: "Log",
    category: "debug",
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
      pin("message", "Message", "in", STRING, "data", true),
    ],
    codegen: (ctx) => {
      const severity = JSON.stringify(ctx.node.properties.severity ?? "log");
      const category = JSON.stringify(
        ctx.node.properties.category ?? "Script",
      );
      ctx.emit(
        `ctx.log(${severity}, ${category}, ctx.formatValue(${ctx.input("message")}));`,
      );
    },
  },
  {
    id: "debug.print",
    title: "Print",
    category: "debug",
    developmentOnlyByDefault: true,
    pins: () =>
      printHudPins(
        pin("value", "Value", "in", BOXED_WILDCARD, "data", true, ""),
      ),
    codegen: (ctx) => {
      ctx.emit(
        `ctx.print(${anyInputText(ctx, "value")}, ${ctx.input("key")}, ${ctx.input("duration")}, ${ctx.input("color")});`,
      );
    },
  },
  {
    id: "debug.printString",
    title: "Print String",
    searchAliases: ["log", "printf", "console"],
    category: "debug",
    developmentOnlyByDefault: true,
    pins: () =>
      printHudPins(pin("inString", "In String", "in", STRING, "data", true, "")),
    codegen: (ctx) => {
      ctx.emit(
        `ctx.print(${ctx.input("inString")}, ${ctx.input("key")}, ${ctx.input("duration")}, ${ctx.input("color")});`,
      );
    },
  },
  {
    id: EXECUTE_SCRIPT_NODE_TYPE,
    title: "Execute Script",
    category: "debug",
    // Add Node finds it by the languages a body is written in; "Script" matches the title.
    searchAliases: ["TypeScript", "JavaScript", "TS", "JS", "Code"],
    latent: false,
    // Only a body ships code: an empty node compiles to nothing that needs trust.
    trustGate: "executeScript",
    trustGateWhen: (properties) => hasExecuteScriptBody(properties.body),
    pins: (properties) => {
      const inputs = readPinRows(properties, "inputs");
      const outputs = readPinRows(properties, "outputs");
      const pins = [
        pin("execIn", "exec", "in", EXEC),
        pin("execOut", "then", "out", EXEC),
      ];
      for (const row of inputs) {
        pins.push(pin(`in_${row.name}`, row.name, "in", row.type));
      }
      for (const row of outputs) {
        pins.push(pin(`out_${row.name}`, row.name, "out", row.type));
      }
      return pins;
    },
    codegen: (ctx) => {
      const inputs = readPinRows(ctx.node.properties, "inputs");
      const outputs = readPinRows(ctx.node.properties, "outputs");
      const nameError = executeScriptNameError(
        [...inputs, ...outputs].map((row) => row.name),
      );
      if (nameError) {
        ctx.emit(`throw new Error(${JSON.stringify(nameError)});`);
        return;
      }
      // The text every Workspace Trust scan judges (`executeScriptBodyText`), so they cannot disagree.
      // The host strips its types; every line stays where the author wrote it, so the anchors hold.
      const authored = executeScriptBodyText(ctx.node.properties.body);
      const stripped = ctx.transformScriptBody ? ctx.transformScriptBody(authored) : { code: authored };
      if ("error" in stripped) {
        const { message, line } = stripped.error;
        ctx.emit(`throw new Error(${JSON.stringify(`Execute Script parse error on line ${line}: ${message}`)});`);
        return;
      }
      const body = stripped.code;
      const fnName = `execScript_${ctx.node.id.replace(/[^A-Za-z0-9_$]/g, "_")}`;
      const isAsync = Boolean(ctx.node.properties.async);
      const outDecls = outputs
        .map((o) => `  let ${o.name} = ${missingValue(ctx, o.type)};`)
        .join("\n");
      const outReturn = `{ ${outputs.map((o) => o.name).join(", ")} }`;
      const params = ["ctx", ...inputs.map((i) => i.name)].join(", ");
      const asyncKw = isAsync ? "async " : "";
      // The body runs in a function of its own, so an early `return` ends the body and the
      // outputs assigned so far are still returned. It opens and closes on the marker lines,
      // which keeps every body line where the anchors expect it.
      const header = `${asyncKw}function ${fnName}(${params}) {\n${outDecls}\n  ${isAsync ? "await (async " : "("}() => { // --- user body ---`;
      const footer = `  })(); // --- end user body ---\n  return ${outReturn};\n}`;
      const bodyLines = body.split("\n");
      const source = `${header}\n${bodyLines.join("\n")}\n${footer}`;
      const headerLineCount = header.split("\n").length;
      ctx.hoist(
        source,
        bodyLines.map((_, index) => ({
          relativeLine: headerLineCount + index + 1,
          bodyLine: index + 1,
        })),
      );
      // Row names can equal the exec pins' names, so look up the prefixed ids.
      // Any container or wildcard value handed to user JS may escape and be aliased,
      // so mark it shared for COW mutators before invoking the user body.
      const inputArgs = inputs.map((i) => {
        let expr = ctx.input(`in_${i.name}`);
        // A default every use shares (an unconnected input's, here or where the value was made) gives way to a copy.
        if (isCopiedByValue(i.type)) {
          hoistCowHelpers(ctx);
          const stored = wiredVariable(ctx, `in_${i.name}`);
          expr = `__cowScript(${expr}${stored ? `, () => ${stored}` : ""})`;
        }
        if (
          i.type.kind === "array" ||
          i.type.kind === "map" ||
          i.type.kind === "resolvingWildcard" ||
          i.type.kind === "boxedWildcard"
        ) {
          return `__cowShare(${expr})`;
        }
        return expr;
      });
      const args = ["ctx", ...inputArgs].join(", ");
      if (isAsync) ctx.requestAsync();
      const call = isAsync ? `(yield ${fnName}(${args}))` : `${fnName}(${args})`;
      if (outputs.length === 0) {
        ctx.emit(`${call};`);
        return;
      }
      const bindings = outputs
        .map((o) => `${o.name}: ${ctx.output(`out_${o.name}`)}`)
        .join(", ");
      ctx.emit(`({ ${bindings} } = ${call});`);
      // The body may return an array or Map that a variable still holds.
      for (const o of outputs) {
        const slot = ctx.output(`out_${o.name}`);
        const shared = shareIfContainerType(ctx, o.type, slot);
        if (shared !== slot) ctx.emit(`${shared};`);
      }
    },
  },
  {
    id: "debug.executeConsoleCommand",
    latent: true,
    title: "Execute Console Command",
    category: "debug",
    // Failure is the Failed pin and Error, as on every latent node; Output is what the command printed either way.
    pins: () => [
      pin("execIn", "Exec", "in", EXEC),
      pin("completed", "Completed", "out", EXEC),
      pin("failed", "Failed", "out", EXEC),
      pin("command", "Command", "in", STRING),
      pin("output", "Output", "out", STRING),
      pin("error", "Error", "out", STRING),
    ],
    codegen: (ctx) => {
      const result = `__command_${ctx.node.id.replace(/[^A-Za-z0-9_$]/g, "_")}`;
      ctx.emit(`const ${result} = (yield ctx.executeConsoleCommandAsync(${ctx.input("command")}));`);
      ctx.emit(`${ctx.output("output")} = ${result}.output;`);
      ctx.emit(`${ctx.output("error")} = ${result}.success ? "" : ${result}.output;`);
      ctx.branch?.(`${result}.success`, "Completed", "Failed");
    },
  },
  {
    id: "debug.reportCommand",
    title: "Report Command",
    category: "debug",
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
      pin("success", "Success", "in", BOOL),
      pin("output", "Output", "in", STRING),
    ],
    codegen: (ctx) => {
      ctx.emit(
        `ctx.reportCommand(${ctx.input("success")}, ${ctx.input("output")});`,
      );
    },
  },
];
