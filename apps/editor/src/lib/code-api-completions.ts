import type { Completion, CompletionContext, CompletionResult } from "@codemirror/autocomplete";
import type { EditorView } from "@codemirror/view";
import type { NodeApiFunction } from "@haptic/scripting";
import { codeNodeApi, codeNodeApiMath, codeNodeApiReady, codeNodeApiSignature, JS_MATH_MEMBERS, LOAD_ASSET_TYPES } from "./code-api";

const MEMBER = /^[\w$]*$/;

/** Accepting a function writes `name()` with the caret between the parentheses when it takes arguments. */
function applyCall(fn: Pick<NodeApiFunction, "name" | "params">) {
  return (view: EditorView, _completion: Completion, from: number, to: number) => {
    const insert = `${fn.name}()`;
    view.dispatch({
      changes: { from, to, insert },
      selection: { anchor: from + insert.length - (fn.params.length > 0 ? 1 : 0) },
      userEvent: "input.complete",
    });
  };
}

function functionCompletion(fn: NodeApiFunction): Completion {
  return {
    label: fn.name,
    type: "function",
    detail: codeNodeApiSignature(fn),
    info: fn.description || fn.title,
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
