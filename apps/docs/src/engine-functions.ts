import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** A function of the node API as the committed manifest lists it (`packages/scripting-nodes/src/node-api-manifest.json`). */
export type EngineFunction = {
  id: string;
  call: string;
  /** `optional`: a call can leave it out; `undefinedForDefault`: a call passes `undefined` for its default. */
  params: Array<{ name: string; type: string; optional: boolean; undefinedForDefault?: boolean }>;
  returns: string;
  async: boolean;
  trust?: string;
  description: string;
  /** Written for code rather than generated from a node. */
  handWritten?: boolean;
  /** For a hand-written function, the nodes whose work it does, by id; absent when no node does. */
  graphNodes?: string[];
  /** The engine bases a Code asset can extend whose Code classes also have it on `this`; absent when none. */
  memberOf?: string[];
};

export type EngineFunctionManifest = { functions: EngineFunction[]; excluded: Array<{ id: string; reason: string }> };

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

/** The page that lists them, relative to `docs/`. */
export const ENGINE_FUNCTIONS_PAGE = "scripting/engine-functions.md";

/** The manifest the node API test keeps in step with the node catalog. */
export function readEngineFunctions(): EngineFunctionManifest {
  return JSON.parse(readFileSync(path.join(repoRoot, "packages/scripting-nodes/src/node-api-manifest.json"), "utf8")) as EngineFunctionManifest;
}

/** A node page: its path relative to `scripting/`, its title, and its summary (the paragraph under its title) without links. */
export type NodePage = { path: string; title: string; summary: string };

/** Each node page under `scripting/` by its `node:` id. */
export function nodePagesById(docsRoot: string): Map<string, NodePage> {
  const pages = new Map<string, NodePage>();
  const scripting = path.join(docsRoot, "scripting");
  for (const entry of readdirSync(scripting, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    for (const file of readdirSync(path.join(scripting, entry.name))) {
      if (!file.endsWith(".md") || file === "index.md") continue;
      const text = readFileSync(path.join(scripting, entry.name, file), "utf8");
      const node = /^---\n(?:.*\n)*?node: "?([^"\n]+)"?\n/.exec(text)?.[1];
      if (!node) continue;
      const title = /^# (.+)$/m.exec(text)?.[1]?.trim() ?? "";
      const summary = /^# .+\n\n([^\n#|<][^\n]*)/m.exec(text)?.[1] ?? "";
      // Engine functions are Script nodes: where another graph has a node of the same id, the Class page wins.
      if (pages.has(node) && entry.name !== "class") continue;
      // Its links are relative to the node's folder; the text alone reads the same here.
      pages.set(node, { path: `${entry.name}/${file}`, title, summary: summary.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").trim() });
    }
  }
  return pages;
}

/** Code in a table cell: a pipe would end the cell. */
export function codeCell(text: string): string {
  return text.replace(/\|/g, "\\|");
}

/** Text in a table cell: a pipe would end the cell, and `<` would start HTML. */
function textCell(text: string): string {
  return codeCell(text).replace(/</g, "&lt;");
}

/** `(target: Actor | undefined, location: Vector3, strength?: Float)`. */
export function parameterList(fn: Pick<EngineFunction, "params">): string {
  return `(${fn.params.map((param) => `${param.name}${param.optional ? "?" : ""}: ${param.type}${param.undefinedForDefault ? " | undefined" : ""}`).join(", ")})`;
}

function returns(fn: EngineFunction): string {
  return fn.async ? `Promise<${fn.returns}>` : fn.returns;
}

/** The namespace of `Engine.Actor.destroyActor`: `Actor`. */
export function namespaceOf(fn: Pick<EngineFunction, "call">): string {
  return fn.call.split(".")[1]!;
}

/**
 * The Engine Functions reference page: every namespace, and in it every function with its
 * parameters, result and description (the node's tooltip, else its page's summary), linked to its node's page. Generated from the manifest;
 * `engine-functions.test.ts` keeps the committed page equal to it.
 */
export function engineFunctionsPage(manifest: EngineFunctionManifest, pages: ReadonlyMap<string, NodePage>): string {
  const namespaces = new Map<string, EngineFunction[]>();
  for (const fn of manifest.functions) namespaces.set(namespaceOf(fn), [...(namespaces.get(namespaceOf(fn)) ?? []), fn]);
  const lines = [
    "# Engine Functions",
    "",
    "Every engine function a [Code](code.md) class can call, by namespace: `Engine.<Namespace>.<function>`. Each one does what its node does in a graph; [Calling engine functions](code.md#calling-engine-functions) explains the names, the parameters and what each returns. Arguments go by position, so only the last parameters can be left out: those marked `?`. One left out has the value its pin has when nothing is connected to it, its default, or for a Target the object running the code. A parameter typed `| undefined` has a default too, but a required parameter follows it, so you write it: pass `undefined` for the default, as in `Engine.Transform.setActorLocation(undefined, location)`. Where a function is also a member of your class, `this.setActorLocation(location)` takes no object: it acts on the object running the code.",
    "",
    "The functions of **Math**, **Vector**, **Rotator** and **Quaternion** are also members of `Math` in Code, except where JavaScript's `Math` already has a member of that name.",
    "",
    "A few functions are written for code rather than made from one node: `Engine.Assets.loadAsset`, the Save Game field functions, `Engine.GlobalEvents`, `Engine.Input`, `Engine.Interfaces` and `Engine.Subsystems.get`. Each names the nodes whose work it does in graphs, or says **Code only: no node.**",
    "",
    "This page is generated from the engine's nodes, so it always matches the engine. Nodes with no function, and what to write instead, are in [What is not a function](code.md#what-is-not-a-function).",
  ];
  for (const [namespace, fns] of [...namespaces].sort(([a], [b]) => a.localeCompare(b))) {
    lines.push("", `## ${namespace}`, "", "| Function | Returns | Description |", "| --- | --- | --- |");
    for (const fn of fns) {
      const name = fn.call.split(".")[2]!;
      const page = pages.get(fn.id);
      const signature = codeCell(parameterList(fn));
      const label = page ? `[\`${name}\`](${page.path})\`${signature}\`` : `\`${name}${signature}\``;
      // The node's tooltip, else the summary of its page.
      const notes = [textCell(fn.description || page?.summary || ""), fn.async ? "Waits: use `await`." : "", fn.trust ? "Needs a trusted project." : "", handWrittenNote(fn, pages), thisNote(fn)].filter(Boolean).join(" ");
      lines.push(`| ${label} | \`${codeCell(returns(fn))}\` | ${notes} |`.replace(/ {2,}\|$/, " |"));
    }
  }
  return `${lines.join("\n")}\n`;
}

/** A hand-written function's nodes, linked to their pages ("In graphs: …"), or that it has none. */
function handWrittenNote(fn: EngineFunction, pages: ReadonlyMap<string, NodePage>): string {
  if (!fn.handWritten) return "";
  const nodes = (fn.graphNodes ?? []).flatMap((id) => {
    const page = pages.get(id);
    return page ? [`[${page.title}](${page.path})`] : [];
  });
  if (nodes.length === 0) return "Code only: no node.";
  return `In graphs: ${nodes.length === 1 ? nodes[0]! : `${nodes.slice(0, -1).join(", ")} and ${nodes.at(-1)!}`}.`;
}

/** Which Code classes also have the function on `this`: the bases the manifest lists, nothing when it lists none. */
function thisNote(fn: EngineFunction): string {
  const all = fn.memberOf ?? [];
  if (all.length === 0) return "";
  // The default actor classes (Mesh Actor, Light Actor, …) share one mechanism, so the page names them once. Their
  // ids end in `Actor`; the older engine actor classes keep their names.
  const named = new Set(["Actor", "SceneLayerActor", "SceneStreamingActor"]);
  const defaults = all.filter((id) => id.endsWith("Actor") && !named.has(id));
  const classes = defaults.length > 0 ? [...all.filter((id) => !defaults.includes(id)), "the [default actors](../scenes/actors.md#default-actors)"] : all;
  const list = classes.length === 1 ? classes[0]! : `${classes.slice(0, -1).join(", ")} and ${classes.at(-1)!}`;
  return `Also \`this.${fn.call.split(".")[2]}()\` in Code classes of ${list}.`;
}

type Token = { type: string; tag: string; content: string; children: Token[] | null };
export type CoreState = {
  tokens: Token[];
  env: { relativePath?: string; frontmatter?: Record<string, unknown> };
  Token: new (type: string, tag: string, nesting: -1 | 0 | 1) => Token & { attrSet?(name: string, value: string): void };
};
export type MarkdownIt = { core: { ruler: { push: (name: string, rule: (state: CoreState) => void) => void } } };

/**
 * On a node page whose node is an engine function, an **In code** line after the page's summary:
 * the call, linked to its namespace on the Engine Functions page. Node pages are written by hand;
 * this keeps the line in step with the manifest instead.
 */
export function installEngineFunctionLines(md: MarkdownIt, manifest: EngineFunctionManifest): void {
  const byId = new Map(manifest.functions.map((fn) => [fn.id, fn]));
  md.core.ruler.push("haptic_engine_function_line", (state) => {
    const node = state.env.frontmatter?.node;
    const page = state.env.relativePath ?? "";
    const fn = typeof node === "string" && /^scripting\/[^/]+\/[^/]+\.md$/.test(page) ? byId.get(node) : undefined;
    if (!fn) return;
    const { tokens } = state;
    const titleEnd = tokens.findIndex((token) => token.type === "heading_close" && token.tag === "h1");
    const summaryEnd = tokens.findIndex((token, index) => index > titleEnd && token.type === "paragraph_close");
    const html = new state.Token("html_block", "", 0);
    const anchor = namespaceOf(fn).toLowerCase();
    const call = `${fn.async ? "await " : ""}${fn.call}${parameterList(fn)}`.replace(/&/g, "&amp;").replace(/</g, "&lt;");
    html.content = `<p class="haptic-engine-function"><strong>In code</strong>: <a href="../engine-functions#${anchor}"><code>${call}</code></a></p>\n`;
    tokens.splice((summaryEnd >= 0 ? summaryEnd : titleEnd) + 1, 0, html);
  });
}
