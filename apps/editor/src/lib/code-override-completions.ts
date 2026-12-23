/**
 * Override completion in a Code tab. At member position in the class body (not inside a method), the members of
 * the class's parents it does not define yet: the engine base's events and overridable functions, its Code
 * ancestors' public methods, then the engine member methods its engine base gives `this` (`getActorLocation`,
 * `code-api-members.ts`), once the node API is built. Accepting one writes the whole method (`override`, its
 * signature and a body calling `super`, which returns the parent's result where there is one), indented like the
 * line, with the caret on the body's first line. After `super.` inside a method, the parents' methods by name.
 */
import type { Completion, CompletionContext, CompletionResult } from "@codemirror/autocomplete";
import { ensureSyntaxTree, getIndentUnit, syntaxTree } from "@codemirror/language";
import type { EditorState, TransactionSpec } from "@codemirror/state";
import { ASSET_TYPES } from "@haptic/core";
import type { CodeBaseMember } from "@haptic/object-model";
import { CODE_DEBUG_COMMAND_STATIC, type CodeField, type CodeMethod } from "./code-source";
import { codeNodeApiReady } from "./code-api";
import { engineMemberMethod, type EngineMemberMethod } from "./code-api-declarations";
import { codeApiMembersOf } from "./code-api-members";
import { codeAncestorStub, codeBaseTicks, codeMemberSignature, codeMemberStub, type CodeStubMember } from "./code-members";

/** A Code ancestor's public method, as its saved header lists it (`CodeHeaderMeta.codeMethods`). */
export type CodeAncestorMethod = Pick<CodeMethod, "name" | "params" | "returnAnnotation" | "sealed"> & { isAsync?: true };

/** A Code ancestor's public field, as its saved header lists it (`CodeHeaderMeta.codeFields`). */
export type CodeAncestorField = Pick<CodeField, "name" | "annotation">;

/** A Code ancestor: the class name its source declares and its public methods and fields. */
export interface CodeAncestor {
  className: string;
  methods: readonly CodeAncestorMethod[];
  fields: readonly CodeAncestorField[];
}

/** What a Code tab knows about its class's parents. */
export interface CodeParentMembers {
  /** The engine base's members (`codeBaseMembersFor`). */
  members: readonly CodeBaseMember[];
  /** Its Code ancestors, nearest first, up to the engine base. */
  ancestors: readonly CodeAncestor[];
  /** The engine base it extends, whose engine members `this.` also lists (`code-api-members.ts`). */
  engineBase?: string;
}

type StubMember = CodeStubMember;

/** An engine member method a stub overrides, declared as `haptic.d.ts` declares it on `this`. */
export type EngineMemberStub = EngineMemberMethod & { name: string; engineMember: true; detail?: string; description?: string };

/** What an override stub is written from: an event, function or Code ancestor's method, or an engine member method. */
export type OverrideStub = StubMember | EngineMemberStub;

/**
 * The method overriding engine member `member`, at `indent`: marked `override` (and `async` where the member waits),
 * declared as the engine declares it, its body calling `super` and returning its result unless that is `void`.
 */
export function codeEngineMemberStub(member: EngineMemberStub, indent = "  ", unit = "  "): string {
  const call = `super.${member.name}(${member.args.join(", ")})`;
  const result = member.async ? /^Promise<(.*)>$/.exec(member.returns)?.[1] ?? member.returns : member.returns;
  const body = result === "void" ? `${member.async ? "await " : ""}${call};` : `return ${call};`;
  return `${indent}override ${member.async ? "async " : ""}${member.name}(${member.params.join(", ")}): ${member.returns} {\n${indent}${unit}${body}\n${indent}}`;
}

let engineStubs: { base: string; stubs: EngineMemberStub[] } | null = null;

/** Engine base `base`'s member methods as stubs; empty until the node API is built, so typing never waits for it. */
export function codeEngineMemberStubs(base: string | undefined): readonly EngineMemberStub[] {
  if (!base || !codeNodeApiReady()) return [];
  if (engineStubs?.base === base) return engineStubs.stubs;
  const types = new Set<string>([...ASSET_TYPES, "Class"]);
  const stubs = codeApiMembersOf(base).flatMap((member): EngineMemberStub[] => {
    const method = engineMemberMethod(member, types);
    return method ? [{ ...method, name: member.name, engineMember: true, detail: member.detail, description: member.description }] : [];
  });
  engineStubs = { base, stubs };
  return stubs;
}

/** The parents' members, engine ones first, then every Code ancestor's methods nearest first, each name once. */
function parentStubs(parents: CodeParentMembers): StubMember[] {
  const stubs = new Map<string, StubMember>();
  for (const member of parents.members) stubs.set(member.name, member);
  for (const method of parents.ancestors.flatMap((ancestor) => ancestor.methods)) if (!stubs.has(method.name)) stubs.set(method.name, codeAncestorStub(method));
  return [...stubs.values()];
}

/** Nodes inside which the caret is in a method, a value or a comment, never at member position. */
const NOT_MEMBER_POSITION = new Set([
  "Block", "ParamList", "ArgList", "ArrowFunction", "FunctionExpression", "ObjectExpression", "ArrayExpression",
  "TemplateString", "String", "LineComment", "BlockComment", "TypeAnnotation",
]);

/** `override ` already typed before the name, which the stub then does not write again. */
const TYPED_OVERRIDE = /^\s*override\s+$/;

function typedOverride(state: EditorState, from: number): boolean {
  const line = state.doc.lineAt(from);
  return TYPED_OVERRIDE.test(state.doc.sliceString(line.from, from));
}

/** `static ` (and maybe `override `) already typed before the name: only a static is offered there. */
const TYPED_STATIC = /^\s*static\s+(override\s+)?$/;

function typedStatic(state: EditorState, from: number): RegExpExecArray | null {
  const line = state.doc.lineAt(from);
  return TYPED_STATIC.exec(state.doc.sliceString(line.from, from));
}

/**
 * Whether `pos` is where a class member starts: directly in a class body, at the start of its line or after an
 * `override` typed there.
 */
export function isClassMemberPosition(state: EditorState, pos: number, wordFrom = pos): boolean {
  const line = state.doc.lineAt(wordFrom);
  if (state.doc.sliceString(line.from, wordFrom).trim() !== "" && !typedOverride(state, wordFrom) && !typedStatic(state, wordFrom)) return false;
  const tree = ensureSyntaxTree(state, pos, 50) ?? syntaxTree(state);
  for (let node: ReturnType<typeof tree.resolveInner> | null = tree.resolveInner(pos, -1); node; node = node.parent) {
    if (NOT_MEMBER_POSITION.has(node.name)) return false;
    if (node.name === "ClassBody") return true;
  }
  return false;
}

/**
 * The edit accepting override `member` makes when `from`–`to` holds what was typed of its name: the whole method,
 * its later lines indented as the line it starts on, the caret at the end of the body's first line.
 */
export function codeOverrideInsertion(state: EditorState, from: number, to: number, member: OverrideStub): TransactionSpec {
  const line = state.doc.lineAt(from);
  const indent = /^\s*/.exec(line.text)![0];
  const unit = " ".repeat(getIndentUnit(state));
  // The first line starts where the name was typed; the line already has its indent, and maybe `override `.
  const stub = ("engineMember" in member ? codeEngineMemberStub(member, indent, unit) : codeMemberStub(member, indent, unit)).slice(indent.length);
  const text = typedOverride(state, from) ? stub.slice("override ".length) : stub;
  const bodyLineEnd = text.indexOf("\n", text.indexOf("\n") + 1);
  return { changes: { from, to, insert: text }, selection: { anchor: from + bodyLineEnd } };
}

function overrideOption(member: StubMember): Completion {
  return {
    label: member.name,
    type: "method",
    detail: codeMemberSignature(member),
    ...(member.description ? { info: member.description } : {}),
    boost: 20,
    apply: (view, _completion, from, to) => view.dispatch(codeOverrideInsertion(view.state, from, to, member)),
  };
}

/** An engine member's override: after the parents' events and methods, marked as the engine's. */
function engineMemberOption(member: EngineMemberStub): Completion {
  return {
    label: member.name,
    type: "method",
    detail: `Engine Member ${member.detail ?? ""}`.trim(),
    ...(member.description ? { info: member.description } : {}),
    boost: 10,
    apply: (view, _completion, from, to) => view.dispatch(codeOverrideInsertion(view.state, from, to, member)),
  };
}

/** The constructor stub at member position: `super()`, then `this.tickEnabled = true` where the base ticks. */
export function codeConstructorInsertion(state: EditorState, from: number, to: number, ticks: boolean): TransactionSpec {
  const line = state.doc.lineAt(from);
  const indent = /^\s*/.exec(line.text)![0];
  const unit = " ".repeat(getIndentUnit(state));
  const text = [`constructor() {`, `${indent}${unit}super();`, ...(ticks ? [`${indent}${unit}this.tickEnabled = true;`] : []), `${indent}}`].join("\n");
  return { changes: { from, to, insert: text }, selection: { anchor: from + text.lastIndexOf("\n") } };
}

function constructorOption(ticks: boolean): Completion {
  return {
    label: "constructor",
    type: "method",
    detail: "()",
    boost: 30,
    apply: (view, _completion, from, to) => view.dispatch(codeConstructorInsertion(view.state, from, to, ticks)),
  };
}

/**
 * A Debug Command's `static override debugCommand = { … }` at member position, writing what is not typed yet of
 * `static override `, with the caret in the name's quotes.
 */
export function codeDebugCommandInsertion(state: EditorState, from: number, to: number): TransactionSpec {
  const typed = typedStatic(state, from);
  const prefix = typed ? (typed[1] ? "" : "override ") : "static override ";
  // Annotated as haptic.d.ts declares it, so a child class may name only what it changes.
  const text = `${prefix}${CODE_DEBUG_COMMAND_STATIC}: DebugCommandInfo = { name: "", description: "", category: "game" };`;
  return { changes: { from, to, insert: text }, selection: { anchor: from + text.indexOf('""') + 1 } };
}

function debugCommandOption(): Completion {
  return {
    label: CODE_DEBUG_COMMAND_STATIC,
    type: "property",
    detail: "{ name, description, category }",
    info: "The console command this Debug Command registers.",
    boost: 25,
    apply: (view, _completion, from, to) => view.dispatch(codeDebugCommandInsertion(view.state, from, to)),
  };
}

/**
 * Override and `super.` completions, or null where neither applies (the caller's other completions then run).
 * `defined` are the names the class declares; `describe` gives an event member's description from its node.
 */
export function codeOverrideCompletions(
  context: CompletionContext,
  parents: CodeParentMembers,
  defined: ReadonlySet<string>,
  describe?: (member: CodeBaseMember) => string | undefined,
): CompletionResult | null {
  const superMember = context.matchBefore(/super\.[\w$]*$/);
  if (superMember) {
    const options = parentStubs(parents).map((member): Completion => ({ label: member.name, type: "method", detail: codeMemberSignature(member) }));
    return { from: superMember.from + "super.".length, options, validFor: /^[\w$]*$/ };
  }
  const word = context.matchBefore(/[\w$]+$/);
  if (!word && !context.explicit) return null;
  const from = word?.from ?? context.pos;
  if (!isClassMemberPosition(context.state, context.pos, from)) return null;
  // A Debug Command without `debugCommand` is offered it; after `static ` it is the only member offered.
  const commands = parents.members.some((member) => member.eventType === "flow.event.commandRun") &&
    !/\bstatic\s+(?:override\s+)?debugCommand\b/.test(context.state.doc.toString());
  if (typedStatic(context.state, from)) return commands ? { from, options: [debugCommandOption()], validFor: /^[\w$]*$/ } : null;
  const stubs = parentStubs(parents);
  const offered = new Set(stubs.map((member) => member.name));
  // A sealed method (`@sealed`) is never overridden, so it is not offered; `super.` still lists it.
  const sealed = new Set(parents.ancestors.flatMap((ancestor) => ancestor.methods.filter((method) => method.sealed).map((method) => method.name)));
  const options = [
    ...stubs.filter((member) => !defined.has(member.name) && !sealed.has(member.name))
      .map((member) => overrideOption({ ...member, description: member.description ?? describe?.(member as CodeBaseMember) })),
    // A Code ancestor's method of the same name is what super reaches first, so it is offered as that.
    ...codeEngineMemberStubs(parents.engineBase).filter((member) => !defined.has(member.name) && !offered.has(member.name)).map(engineMemberOption),
  ];
  // A class with no constructor is offered the one New Asset writes for its base.
  if (!/\bconstructor\s*\(/.test(context.state.doc.toString()) && !typedOverride(context.state, from)) options.unshift(constructorOption(codeBaseTicks(parents.members)));
  if (commands && !typedOverride(context.state, from)) options.push(debugCommandOption());
  return options.length > 0 ? { from, options, validFor: /^[\w$]*$/ } : null;
}
