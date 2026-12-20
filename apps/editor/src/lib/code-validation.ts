/**
 * The problems a Code class has against its Parent, which the source alone cannot tell: checked on every compile,
 * so they appear (and clear) as soon as the Parent changes. Reparenting never edits methods, so a class moved to
 * another base keeps methods its new base never calls; these say so instead.
 *
 * - `code.super_member` (error, at the call): `super.<name>()` where no parent has `<name>` (the engine base's
 *   members, its Code ancestors' public methods and the base API).
 * - `code.foreign_member` (error, at the method): a method named after a member of another engine base, never of this
 *   class's base, so the engine never calls it.
 * - `code.override_params` (warning, at the method): an override with more required parameters than the engine passes.
 * - `code.override_missing` (error, at the member): `override` on a member no parent has. A static member never
 *   overrides one, except a Debug Command's `debugCommand`, which its base declares.
 * - `code.override_keyword` (error, at the member): a method (or a Debug Command's static `debugCommand`) that
 *   replaces a parent's without `override`, as a graph Class may not take a parent's member's name unmarked. The
 *   keyword is TypeScript's and the strip removes it; the Code tab's **Add override** writes it (`codeOverrideFix`).
 * - `code.member_hidden` (error, at the field): a field named like a parent's member, marked `override` or not: a
 *   field cannot replace an event, a function, a Code parent's method or an engine member on `this` (it would hide
 *   it), as a graph Class's variable may not take a parent's member's name.
 * - `code.override_constructor` (error): `override` on the constructor, which never overrides.
 * - `code.dispatcher_override` (error, at the field): `override` on an Event Dispatcher field, which never overrides.
 * - `code.override_sealed` (error, at the member): a method, getter or setter named like a Code ancestor's sealed
 *   method (`@sealed` in its doc comment), which no child may replace.
 *
 * What a member overrides: the engine base's events and functions, its Code ancestors' public methods and the engine
 * members the base gives `this` (a method or field of that name replaces the engine's for this class's code).
 *
 * Private names (`_x`, `#x`) are never members. Ordinary methods and fields are not checked.
 */
import { humanizePropertyLabel } from "@haptic/core";
import { codeBaseIsReferencedObject, isEngineObjectMemberName, type CodeBaseMember } from "@haptic/object-model";
import { engineClassDisplayName, engineMembersByName } from "./code-members";
import { CODE_DEBUG_COMMAND_STATIC, CODE_RESERVED_MEMBERS, type CodeSourceAnalysis, type CodeSourceDiagnostic } from "./code-source";

export interface CodeMemberContext {
  /** The engine members of the class's root engine base. */
  members: readonly CodeBaseMember[];
  /** Its root engine base and Parent as messages name them (`Game Instance`, `Door`). */
  baseName: string;
  parentName: string;
  /** Public methods of its Code ancestors. */
  ancestorMethods: readonly string[];
  /** Its Code ancestors' sealed methods (`@sealed`), each with the class that seals it (the nearest). */
  sealedAncestorMethods?: ReadonlyMap<string, string>;
  /**
   * The engine members its base gives `this` (`this.getActorLocation()`, `code-api-members.ts`). A method of that
   * name replaces the engine's for this class's code, so it is an override as TypeScript reads it, and
   * `super.<name>(…)` reaches the engine's.
   */
  inheritedMembers?: ReadonlySet<string>;
}

export const CODE_SUPER_MEMBER = "code.super_member";
export const CODE_FOREIGN_MEMBER = "code.foreign_member";
export const CODE_OVERRIDE_PARAMS = "code.override_params";
export const CODE_OVERRIDE_MISSING = "code.override_missing";
export const CODE_OVERRIDE_KEYWORD = "code.override_keyword";
export const CODE_OVERRIDE_CONSTRUCTOR = "code.override_constructor";
export const CODE_MEMBER_HIDDEN = "code.member_hidden";
export const CODE_DISPATCHER_OVERRIDE = "code.dispatcher_override";
export const CODE_OVERRIDE_SEALED = "code.override_sealed";

/** The problems of `analysis`'s methods and `super` calls against the class's Parent. */
export function codeMemberDiagnostics(
  analysis: Pick<CodeSourceAnalysis, "methods" | "superCalls" | "members"> & Partial<Pick<CodeSourceAnalysis, "dispatchers">>,
  context: CodeMemberContext,
): CodeSourceDiagnostic[] {
  const diagnostics: CodeSourceDiagnostic[] = [];
  const own = new Map(context.members.map((member) => [member.name, member]));
  const everyBase = engineMembersByName();
  const inherited = new Set(context.ancestorMethods);
  const foreignReported = new Set<string>();
  for (const method of analysis.methods) {
    const member = own.get(method.name);
    if (!member) {
      const foreign = everyBase.get(method.name);
      if (!foreign || inherited.has(method.name)) continue;
      foreignReported.add(method.name);
      diagnostics.push({
        code: CODE_FOREIGN_MEMBER,
        message: `${context.baseName} has no ${foreign[0]!.title}; it will never run.`,
        line: method.line,
        column: method.column,
        length: method.name.length,
      });
      continue;
    }
    // A Debug Command's run takes whatever arguments the command declares.
    if (member.eventType === "flow.event.commandRun") continue;
    const required = method.params.filter((param) => !param.optional).length;
    if (required <= member.params.length) continue;
    diagnostics.push({
      code: CODE_OVERRIDE_PARAMS,
      severity: "warning",
      message: `${method.name} takes ${required} parameters, but the engine passes ${member.params.length} to ${member.title}; the rest are undefined.`,
      line: method.line,
      column: method.column,
      length: method.name.length,
    });
  }
  const engineMembers = context.inheritedMembers ?? new Set<string>();
  const overridable = new Set([...own.keys(), ...inherited, ...engineMembers]);
  const commandBase = context.members.some((member) => member.eventType === "flow.event.commandRun");
  const dispatcherFields = new Set((analysis.dispatchers ?? []).map((dispatcher) => dispatcher.name));
  for (const member of analysis.members) {
    if (member.private) continue;
    const at = { line: member.line, column: member.column, length: member.name.length };
    if (member.kind === "constructor") {
      if (member.override) diagnostics.push({ code: CODE_OVERRIDE_CONSTRUCTOR, message: "A constructor never overrides its parent's; remove override.", ...at });
      continue;
    }
    // A method its Code ancestor seals (`@sealed`) is never replaced, with or without `override`.
    const sealedIn = !member.static && member.kind !== "field" ? context.sealedAncestorMethods?.get(member.name) : undefined;
    if (sealedIn !== undefined) {
      diagnostics.push({
        code: CODE_OVERRIDE_SEALED,
        message: `${member.name} is sealed in ${sealedIn} (@sealed), so it cannot be overridden. Rename this method, or remove @sealed there.`,
        ...at,
      });
      continue;
    }
    // The one static a parent declares: a Debug Command's `debugCommand` (haptic.d.ts declares it on Debug Command).
    const overrides = member.static ? member.name === CODE_DEBUG_COMMAND_STATIC && commandBase : overridable.has(member.name);
    if (member.kind === "field" && !member.static && overrides) {
      diagnostics.push({
        code: CODE_MEMBER_HIDDEN,
        message: `${member.name} hides ${context.parentName}'s ${member.name}; a field cannot replace it, so rename it.`,
        ...at,
      });
    } else if (member.override && !overrides && member.kind === "field" && dispatcherFields.has(member.name)) {
      diagnostics.push({ code: CODE_DISPATCHER_OVERRIDE, message: `${member.name} is an Event Dispatcher; it never overrides, so remove override.`, ...at });
    } else if (member.override && !overrides) {
      // A method named after another base's member already says it will never run.
      if (member.kind === "method" && foreignReported.has(member.name)) continue;
      const title = everyBase.get(member.name)?.[0]?.title ?? humanizePropertyLabel(member.name);
      diagnostics.push({ code: CODE_OVERRIDE_MISSING, message: `${context.parentName} has no ${member.static ? `static ${title}` : title}. Remove override, or rename the member.`, ...at });
    } else if (!member.override && overrides) {
      diagnostics.push({
        code: CODE_OVERRIDE_KEYWORD,
        message: `${member.name} overrides ${context.parentName}'s ${member.name}; mark it override.`,
        ...at,
      });
    }
  }
  // An engine member's super call runs the engine's, as an override of it does with `super.<name>(…)`.
  const callable = new Set([...own.keys(), ...inherited, ...engineMembers, ...CODE_RESERVED_MEMBERS]);
  for (const call of analysis.superCalls) {
    if (callable.has(call.name) || call.name.startsWith("_")) continue;
    const title = everyBase.get(call.name)?.[0]?.title ?? humanizePropertyLabel(call.name);
    diagnostics.push({
      code: CODE_SUPER_MEMBER,
      message: `${context.parentName} has no ${title}. Call a member it has, or remove the super call.`,
      line: call.line,
      column: call.column,
      length: call.name.length,
    });
  }
  // In source order, as the problem list shows them.
  return diagnostics.sort((a, b) => a.line - b.line || a.column - b.column);
}

/**
 * The source with `override` written on the member whose name starts at `line` and `column` (1-based, as a
 * `code.override_keyword` problem names it): after its access and `static` modifiers, before `readonly`, `async`, `get`,
 * `set`, `accessor` and `*`, where TypeScript wants it. Null when the position names no member or it has `override`.
 */
export function codeOverrideFix(source: string, line: number, column: number): string | null {
  const lines = source.split("\n");
  const text = lines[line - 1];
  if (text === undefined || !/^[A-Za-z_$]/.test(text.slice(column - 1))) return null;
  let at = column - 1;
  for (let modifier = /(?:\b(?:async|readonly|get|set|accessor)\s+|\*\s*)$/.exec(text.slice(0, at)); modifier;
    modifier = /(?:\b(?:async|readonly|get|set|accessor)\s+|\*\s*)$/.exec(text.slice(0, at))) at = modifier.index;
  if (/\boverride\s+$/.test(text.slice(0, at))) return null;
  lines[line - 1] = `${text.slice(0, at)}override ${text.slice(at)}`;
  return lines.join("\n");
}

export const CODE_UNREACHABLE_MEMBER = "code.unreachable_member";

/**
 * `code.unreachable_member` (warning, at the member): a public method or field of a class whose objects other code
 * holds references to, named like a member every engine object of its kind already has (`isEngineObjectMemberName`:
 * `spawnOrder`, `getVariable`, `owner`, …). Through another object's reference the engine's own member wins, so only
 * the class's own code (`this.<name>`), graphs and the Inspector reach it. The engine's events a class overrides
 * (`beginPlay`) are not members others call, so they are left out.
 */
export function codeUnreachableMemberDiagnostics(
  analysis: Pick<CodeSourceAnalysis, "methods" | "fields">,
  engineBase: string,
  overridable: ReadonlySet<string> = new Set(engineMembersByName().keys()),
): CodeSourceDiagnostic[] {
  if (!codeBaseIsReferencedObject(engineBase)) return [];
  const members = [
    ...analysis.fields.map((field) => ({ name: field.name, line: field.line, column: field.column })),
    ...analysis.methods.filter((method) => !overridable.has(method.name)).map((method) => ({ name: method.name, line: method.line, column: method.column })),
  ];
  return members.filter((member) => isEngineObjectMemberName(member.name)).map((member): CodeSourceDiagnostic => ({
    code: CODE_UNREACHABLE_MEMBER,
    severity: "warning",
    message: `${member.name} is the engine's own member of every ${engineClassDisplayName(engineBase)}, so other objects cannot reach this one through a reference.`,
    line: member.line,
    column: member.column,
    length: member.name.length,
  })).sort((a, b) => a.line - b.line || a.column - b.column);
}
