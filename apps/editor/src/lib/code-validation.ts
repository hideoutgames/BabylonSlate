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
 *
 * Private names (`_x`, `#x`) are never members. Ordinary methods and fields are not checked.
 */
import { humanizePropertyLabel } from "@haptic/core";
import type { CodeBaseMember } from "@haptic/object-model";
import { engineMembersByName } from "./code-members";
import { CODE_RESERVED_MEMBERS, type CodeSourceAnalysis, type CodeSourceDiagnostic } from "./code-source";

export interface CodeMemberContext {
  /** The engine members of the class's root engine base. */
  members: readonly CodeBaseMember[];
  /** Its root engine base and Parent as messages name them (`Game Instance`, `Door`). */
  baseName: string;
  parentName: string;
  /** Public methods of its Code ancestors. */
  ancestorMethods: readonly string[];
}

export const CODE_SUPER_MEMBER = "code.super_member";
export const CODE_FOREIGN_MEMBER = "code.foreign_member";
export const CODE_OVERRIDE_PARAMS = "code.override_params";

/** The problems of `analysis`'s methods and `super` calls against the class's Parent. */
export function codeMemberDiagnostics(analysis: Pick<CodeSourceAnalysis, "methods" | "superCalls">, context: CodeMemberContext): CodeSourceDiagnostic[] {
  const diagnostics: CodeSourceDiagnostic[] = [];
  const own = new Map(context.members.map((member) => [member.name, member]));
  const everyBase = engineMembersByName();
  const inherited = new Set(context.ancestorMethods);
  for (const method of analysis.methods) {
    const member = own.get(method.name);
    if (!member) {
      const foreign = everyBase.get(method.name);
      if (!foreign || inherited.has(method.name)) continue;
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
  const callable = new Set([...own.keys(), ...inherited, ...CODE_RESERVED_MEMBERS]);
  for (const call of analysis.superCalls) {
    if (callable.has(call.name) || call.name.startsWith("_")) continue;
    const title = everyBase.get(call.name)?.[0]?.title ?? humanizePropertyLabel(call.name);
    diagnostics.push({
      code: CODE_SUPER_MEMBER,
      message: `${context.parentName} has no ${title}.`,
      line: call.line,
      column: call.column,
      length: call.name.length,
    });
  }
  // In source order, as the problem list shows them.
  return diagnostics.sort((a, b) => a.line - b.line || a.column - b.column);
}
