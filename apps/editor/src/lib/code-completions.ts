import type { Completion, CompletionContext, CompletionResult } from "@codemirror/autocomplete";
import { codeBaseBeginsOnLoad, codeBaseTicksOnPause, type CodeBaseMember } from "@haptic/object-model";
import { ScriptHost, type ScriptHostServices } from "@haptic/runtime";
import { codeAncestorStub, codeBaseTicks, codeMemberSignature } from "./code-members";
import type { CodeAncestor, CodeParentMembers } from "./code-override-completions";
import type { CodeSourceAnalysis } from "./code-source";
import { applyCall, codeApiCompletions, codeObjectCompletions, codeGlobalCompletions, withEngineMembers } from "./code-api-completions";
import { codeEngineClassAt } from "./code-object-refs";
import { loadCodeTools } from "./code-tools";

/** What every Code class has from its base class (`CodeClassTable`'s root class). */
export const CODE_BASE_MEMBERS: readonly Completion[] = [
  { label: "self", type: "property", detail: "the engine object this runs on" },
  { label: "owner", type: "property", detail: "a component's actor" },
  { label: "ctx", type: "property", detail: "the script API of this call" },
  { label: "deltaSeconds", type: "property", detail: "seconds this tick covers" },
  { label: "log", type: "method", detail: "(...values) to the Output Log" },
  { label: "print", type: "method", detail: "(value, duration?) on screen" },
  { label: "destroy", type: "method", detail: "() the actor" },
];

/** What a class of a base that ticks also has: its Tick settings, read every frame. */
export const CODE_TICK_MEMBERS: readonly Completion[] = [
  { label: "tickEnabled", type: "property", detail: "whether tick runs" },
  { label: "tickInterval", type: "property", detail: "seconds of game time between ticks, 0 every frame" },
];

/** What a class of an actor or the Game Instance has besides: its Tick on Pause. */
const CODE_BEGIN_ON_LOAD: Completion = { label: "beginPlayOnLoad", type: "property", detail: "whether beginPlay runs when Load Game makes the actor" };
const CODE_TICK_ON_PAUSE: Completion = { label: "tickOnPause", type: "property", detail: "whether tick runs while the game is paused" };

let contextMembers: readonly string[] | null = null;

/**
 * The script context's member names, read from a context of a host with no services: every member is
 * on the context's prototype chain (`createScriptContextClass`), so the list follows the runtime's own.
 */
export function scriptContextMemberNames(): readonly string[] {
  if (contextMembers) return contextMembers;
  const names = new Set<string>();
  try {
    const host = new ScriptHost({ reportError: () => undefined, log: () => undefined } as unknown as ScriptHostServices);
    for (let proto: object | null = host.createContext(null, 0, 0); proto && proto !== Object.prototype; proto = Object.getPrototypeOf(proto)) {
      for (const name of Object.getOwnPropertyNames(proto)) {
        if (name !== "constructor" && /^[A-Za-z][\w$]*$/.test(name)) names.add(name);
      }
    }
  } catch {
    // An unreadable host leaves the list empty; completion still offers the base members.
  }
  contextMembers = [...names].sort();
  return contextMembers;
}

/** A Code ancestor's public fields and methods as `this.` lists them: after the class's own, marked with its name. */
function ancestorCompletions(ancestor: CodeAncestor): Completion[] {
  return [
    ...ancestor.fields.map((field): Completion => ({
      label: field.name,
      type: "property",
      detail: field.annotation ? `${ancestor.className}: ${field.annotation}` : ancestor.className,
      boost: 5,
    })),
    ...ancestor.methods.map((method): Completion => ({
      label: method.name,
      type: "method",
      detail: `${ancestor.className} ${codeMemberSignature(codeAncestorStub(method))}`,
      boost: 5,
      apply: applyCall(method),
    })),
  ];
}

/**
 * After the `.` of any other expression (`movement.`, `this.slider?.`, `Engine.Component.getComponent(…).`), the members
 * of the engine object it holds as far as the source tells (`codeEngineClassAt`); null where the caret follows no
 * `.`, and resolves to null where the source does not say, so the default completions apply.
 */
function objectCompletions(context: CompletionContext): Promise<CompletionResult | null> | null {
  const before = context.state.sliceDoc(Math.max(0, context.pos - 200), context.pos);
  const match = /[\w$)\]!]\s*\??\.\s*([\w$]*)$/.exec(before);
  // `super.` lists the parents' methods, and a number's decimal point (`1.5`) is no member access.
  if (!match || /(?<![\w$.])(?:super\s*\.\s*[\w$]*|\d+\.\d*)$/.test(before)) return null;
  const from = context.pos - match[1]!.length;
  const dot = context.state.sliceDoc(0, from).lastIndexOf(".");
  return loadCodeTools().then((tools) => {
    if (context.aborted) return null;
    const source = context.state.doc.toString();
    const classId = codeEngineClassAt(source, dot, context.pos, (text) => tools.analyze(text, "Object").stripped, (code) => tools.parse(code));
    return classId === null ? null : { from, options: codeObjectCompletions(classId), validFor: /^[\w$]*$/ };
  });
}

/**
 * A Code tab's completions: after `this.ctx.` the script context's members, after `this.` the class's own
 * fields and methods, its Code ancestors' (nearest first), the base class's API and its engine base's engine
 * members; after another reference the members of the engine object it holds (`objectCompletions`); at member position the parents' members it can
 * override, and after `super.` the parents' methods (`codeOverrideCompletions`); `Engine` and `Math` where a name is
 * typed in an expression (`codeGlobalCompletions`); null elsewhere, so the
 * editor's default completions (the document's own declarations) apply. Authored code never runs to find them.
 */
export function codeCompletionSource(
  analysis: Pick<CodeSourceAnalysis, "fields" | "methods" | "members"> | null,
  parents?: CodeParentMembers,
  describe?: (member: CodeBaseMember) => string | undefined,
) {
  // What the class declares, which override completion does not offer again: its methods, fields and accessors.
  const defined = new Set([
    ...(analysis?.methods ?? []).map((method) => method.name),
    ...(analysis?.members ?? []).filter((member) => !member.static && member.kind !== "constructor").map((member) => member.name),
  ]);
  return (context: CompletionContext): CompletionResult | null | Promise<CompletionResult | null> => {
    const engineApi = codeApiCompletions(context);
    if (engineApi) return engineApi;
    const ctxMember = context.matchBefore(/this\.ctx\.[\w$]*$/);
    if (ctxMember) {
      const from = ctxMember.from + "this.ctx.".length;
      return { from, options: scriptContextMemberNames().map((label) => ({ label, type: "method" })), validFor: /^[\w$]*$/ };
    }
    const ownMember = context.matchBefore(/this\.[\w$]*$/);
    if (!ownMember) {
      const members = objectCompletions(context);
      if (members) return members;
      // `Engine` and `Math` where an expression goes; elsewhere (member position) the parents' members.
      const globals = codeGlobalCompletions(context);
      if (globals || !parents) return globals;
      // Reads the syntax tree, so it loads with the code editor rather than with the Editor route.
      return import("./code-override-completions").then((module) =>
        context.aborted ? null : module.codeOverrideCompletions(context, parents, defined, describe));
    }
    const own: Completion[] = [
      ...(analysis?.fields ?? []).map((field): Completion => ({ label: field.name, type: "property", boost: 10 })),
      // Accepting a method writes the call, the caret inside the parentheses when it takes arguments.
      ...(analysis?.methods ?? []).map((method): Completion => ({ label: method.name, type: "method", boost: 10, apply: applyCall(method) })),
    ];
    const inherited = (parents?.ancestors ?? []).flatMap(ancestorCompletions);
    const base = parents && codeBaseTicks(parents.members) ? [...CODE_BASE_MEMBERS, ...CODE_TICK_MEMBERS, ...(parents.engineBase && codeBaseTicksOnPause(parents.engineBase) ? [CODE_TICK_ON_PAUSE] : []), ...(parents.engineBase && codeBaseBeginsOnLoad(parents.engineBase) ? [CODE_BEGIN_ON_LOAD] : [])] : CODE_BASE_MEMBERS;
    // The first of a name wins: the class's own, then the nearest ancestor's, then the base API's.
    const byLabel = new Map<string, Completion>();
    for (const option of [...own, ...inherited, ...base]) if (!byLabel.has(option.label)) byLabel.set(option.label, option);
    const options = [...byLabel.values()];
    const result = { from: ownMember.from + "this.".length, options, validFor: /^[\w$]*$/ };
    // Then the engine members the class's base gives `this` (`this.getActorLocation()`), after its own and the base API.
    return withEngineMembers(result, parents?.engineBase);
  };
}
