import type { Completion, CompletionContext, CompletionResult } from "@codemirror/autocomplete";
import type { EditorView } from "@codemirror/view";
import type { NodeApiFunction } from "@haptic/scripting";
import { CODE_COMPONENT_CLASSES } from "@haptic/object-model";
import { docsNodeKey } from "@haptic/build-config/docs-index-format";
import { codeApiMembersOf, codeComponentMembersOf, type CodeApiMember } from "./code-api-members";
import { loadDocumentationIndex } from "./documentation-index";
import { codeNodeApi, codeNodeApiMath, codeNodeApiReady, codeNodeApiSignature, JS_MATH_MEMBERS, LOAD_ASSET_TYPES } from "./code-api";

const MEMBER = /^[\w$]*$/;

/** Accepting a function writes `name()` with the caret between the parentheses when it takes arguments. */
export function applyCall(fn: { name: string; params: readonly unknown[] }) {
  return (view: EditorView, _completion: Completion, from: number, to: number) => {
    const insert = `${fn.name}()`;
    view.dispatch({
      changes: { from, to, insert },
      selection: { anchor: from + insert.length - (fn.params.length > 0 ? 1 : 0) },
      userEvent: "input.complete",
    });
  };
}

/**
 * A function's description: its node's summary on the node's documentation page, else what a hand-written function
 * says, else its title. The documentation index loads the first time a completion shows its description.
 */
export async function codeFunctionDescription(fn: Pick<NodeApiFunction, "id" | "description" | "title">): Promise<string> {
  const index = await loadDocumentationIndex().catch(() => null);
  return index?.nodes[docsNodeKey("script", fn.id)]?.summary || fn.description || fn.title;
}

/** `codeFunctionDescription` as a completion's lazy info. */
export function codeFunctionInfo(fn: Pick<NodeApiFunction, "id" | "description" | "title">): () => Promise<Node> {
  return async () => {
    const info = document.createElement("div");
    info.textContent = await codeFunctionDescription(fn);
    return info;
  };
}

function functionCompletion(fn: NodeApiFunction): Completion {
  return {
    label: fn.name,
    type: "function",
    detail: codeNodeApiSignature(fn),
    info: codeFunctionInfo(fn),
    apply: applyCall(fn),
  };
}

let namespaces: Completion[] | null = null;
const functions = new Map<string, Completion[]>();
let math: Completion[] | null = null;

/** `Engine.`: one entry per namespace. */
function namespaceCompletions(): Completion[] {
  if (namespaces) return namespaces;
  const counts = new Map<string, number>();
  for (const fn of codeNodeApi().functions) counts.set(fn.namespace, (counts.get(fn.namespace) ?? 0) + 1);
  namespaces = [...counts].map(([label, count]) => ({ label, type: "namespace", detail: `${count} function${count === 1 ? "" : "s"}` }));
  return namespaces;
}

function namespaceFunctions(namespace: string): Completion[] {
  let list = functions.get(namespace);
  if (!list) {
    list = codeNodeApi().functions.filter((fn) => fn.namespace === namespace).map(functionCompletion);
    functions.set(namespace, list);
  }
  return list;
}

/** `Math.`: JavaScript's members as they are, then the engine's additions. */
function mathCompletions(): Completion[] {
  if (math) return math;
  const own: Completion[] = [...JS_MATH_MEMBERS].sort().map((label) => {
    const value = (globalThis.Math as unknown as Record<string, unknown>)[label];
    return typeof value === "function"
      ? { label, type: "function", detail: "JavaScript", apply: applyCall({ name: label, params: value.length > 0 ? [{ name: "x", type: "", optional: false }] : [] }) }
      : { label, type: "constant", detail: "JavaScript" };
  });
  math = [...own, ...[...codeNodeApiMath().values()].map(functionCompletion)];
  return math;
}

/**
 * Completions for the node API in a Code tab, or null where the caret is not after `Engine.`,
 * `Engine.<Namespace>.` or `Math.`. Before the API's idle build has finished, the list comes a turn later,
 * from the same build finished then.
 */
export function codeApiCompletions(context: CompletionContext): CompletionResult | null | Promise<CompletionResult | null> {
  // The type argument of `Engine.Assets.loadAsset<…>`: the asset types it checks.
  const assetType = context.matchBefore(/(?<![\w$.])Engine\.Assets\.loadAsset<[\w$]*$/);
  if (assetType) {
    const from = assetType.from + assetType.text.indexOf("<") + 1;
    return { from, options: [...LOAD_ASSET_TYPES].sort().map((label) => ({ label, type: "type" })), validFor: MEMBER };
  }
  const member = context.matchBefore(/(?<![\w$.])Engine\.([A-Za-z_$][\w$]*)\.[\w$]*$/);
  const engine = member ? null : context.matchBefore(/(?<![\w$.])Engine\.[\w$]*$/);
  const mathMember = member || engine ? null : context.matchBefore(/(?<![\w$.])Math\.[\w$]*$/);
  if (!member && !engine && !mathMember) return null;
  const list = (): CompletionResult | null => {
    if (member) {
      const namespace = /^Engine\.([\w$]+)\./.exec(member.text)![1]!;
      const options = namespaceFunctions(namespace);
      if (options.length === 0) return null;
      return { from: member.from + `Engine.${namespace}.`.length, options, validFor: MEMBER };
    }
    if (engine) return { from: engine.from + "Engine.".length, options: namespaceCompletions(), validFor: MEMBER };
    return { from: mathMember!.from + "Math.".length, options: mathCompletions(), validFor: MEMBER };
  };
  if (codeNodeApiReady()) return list();
  return Promise.resolve().then(() => (context.aborted ? null : list()));
}

const memberCompletions = new Map<string, Completion[]>();

/** An engine member as completion lists it. */
function memberCompletion(member: CodeApiMember): Completion {
  // What a call writes: the function's parameters, less the object it binds.
  const params = member.fn ? member.fn.params.filter((_, index) => index !== member.fn!.selfParam?.index) : member.signature?.params ?? [];
  return {
    label: member.name,
    type: member.kind === "method" ? "method" : "property",
    detail: member.readOnly ? `${member.detail} (read-only)` : member.detail,
    info: member.fn ? codeFunctionInfo(member.fn) : member.description,
    // The caret goes inside the parentheses when the member takes arguments.
    ...(member.kind === "method" ? { apply: applyCall({ name: member.name, params }) } : {}),
  };
}

/** The engine members of base `base` as `this.` lists them: after the class's own and the base API (lower boost). */
function engineMemberCompletions(base: string): Completion[] {
  let list = memberCompletions.get(base);
  if (!list) memberCompletions.set(base, list = codeApiMembersOf(base).map((member) => ({ ...memberCompletion(member), boost: -1 })));
  return list;
}

const componentCompletions = new Map<string, Completion[]>();

/** What a reference to a component of engine class `classId` has: its own variables and functions first, then every component's. */
export function codeComponentCompletions(classId: string): Completion[] {
  let list = componentCompletions.get(classId);
  if (!list) {
    list = codeComponentMembersOf(classId).map((member) => ({ ...memberCompletion(member), boost: member.bases.includes(classId) ? 1 : 0 }));
    componentCompletions.set(classId, list);
  }
  return list;
}

/** `result` with base `base`'s engine members added after its own options; a turn later before the API is built. */
export function withEngineMembers(result: CompletionResult, base: string | undefined): CompletionResult | Promise<CompletionResult> {
  if (!base) return result;
  const add = (): CompletionResult => {
    const labels = new Set(result.options.map((option) => option.label));
    return { ...result, options: [...result.options, ...engineMemberCompletions(base).filter((option) => !labels.has(option.label))] };
  };
  return codeNodeApiReady() ? add() : Promise.resolve().then(add);
}

/** Nodes inside which a name is not an expression: text, a type, an import, or what a declaration names. */
const NOT_EXPRESSION = ["String", "TemplateString", "LineComment", "BlockComment", "TypeAnnotation", "TypeArgList",
  "TypeParamList", "TypeAliasDeclaration", "InterfaceDeclaration", "ImportDeclaration", "ExportDeclaration", "ClassBody", "Block"];

/**
 * `Engine`, `Math` and the engine component classes where a value is read. Offered at once: they are just names, the API
 * behind them builds later.
 */
const GLOBALS: readonly Completion[] = [
  { label: "Engine", type: "namespace", detail: "Engine functions" },
  { label: "Math", type: "namespace", detail: "Math functions" },
  ...[...CODE_COMPONENT_CLASSES.keys()].map((label): Completion => ({ label, type: "class", detail: "Component class", boost: -1 })),
];

/**
 * `Engine`, `Math` and the component classes while a name is typed where an expression goes in a Code tab; null after a `.`, in a string,
 * comment, type or import, and at member position in a class body, where override completion offers the parents' members.
 */
export function codeGlobalCompletions(context: CompletionContext): CompletionResult | null {
  const word = context.matchBefore(/[\w$]+$/);
  if (!word && !context.explicit) return null;
  const from = word?.from ?? context.pos;
  // A member (`x.Eng`, `x?.Eng`), never a global.
  if (/\.\s*$/.test(context.state.sliceDoc(Math.max(0, from - 64), from))) return null;
  // The closest node that decides; inside a method's or a function's body (`Block`) every name is an expression.
  const owner = context.tokenBefore(NOT_EXPRESSION);
  if (owner && owner.type.name !== "Block") {
    if (owner.type.name !== "ClassBody") return null;
    // In a class body only a field's starting value is an expression (`speed = Eng`), never the member's own name.
    const line = context.state.doc.lineAt(from);
    if (!/=\s*$/.test(context.state.sliceDoc(line.from, from))) return null;
  }
  return { from, options: GLOBALS, validFor: MEMBER };
}
