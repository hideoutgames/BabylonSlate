/**
 * The members Code reaches on references to engine objects, as the committed manifest lists them
 * (`code-object-manifest.json`): what the docs' Component Members page is made from. Read from the members the compiler
 * installs (`codeApiMembers`), so neither can name what the other does not have.
 */
import { CODE_COMPONENT_CLASSES, codeEngineClassName, codeReferenceClasses, ENGINE_CLASS_SCRIPT_APIS } from "@haptic/object-model";
import { nodeApiParamsWithout } from "@haptic/scripting";
import { codeApiMembersOf, type CodeApiMember } from "./code-api-members";

export interface CodeObjectManifestMember {
  /** Its name in graphs: a variable's, a function's, or a node's title. */
  title: string;
  name: string;
  /** A variable's type, or a function's result. */
  type: string;
  readOnly?: true;
  /** A function's parameters; absent for a variable. */
  params?: Array<{ name: string; type: string; optional?: true }>;
  async?: true;
}

export interface CodeObjectManifestClass {
  classId: string;
  name: string;
  component?: true;
  members: CodeObjectManifestMember[];
}

function manifestMember(member: CodeApiMember): CodeObjectManifestMember {
  if (member.kind === "property") return { title: member.title, name: member.name, type: member.type!, ...(member.readOnly ? { readOnly: true } : {}) };
  const signature = member.fn ? { params: nodeApiParamsWithout(member.fn.params, member.fn.selfParam!.index), returns: member.fn.returns } : member.signature!;
  return {
    title: member.title, name: member.name, type: signature.returns,
    params: signature.params.map(({ name, type, optional }) => ({ name, type, ...(optional ? { optional: true as const } : {}) })),
    ...(member.async ? { async: true } : {}),
  };
}

/** Every engine component, then the other engine objects, each with its own members; a default actor's are its component's. */
export function codeObjectManifest(): CodeObjectManifestClass[] {
  const forwarding = new Set(ENGINE_CLASS_SCRIPT_APIS.flatMap((api) => (api.forwardComponentClassId ? [api.classId] : [])));
  return codeReferenceClasses().filter((classId) => !forwarding.has(classId)).map((classId) => {
    const name = codeEngineClassName(classId);
    return { classId, name, ...(CODE_COMPONENT_CLASSES.has(name) ? { component: true as const } : {}), members: codeApiMembersOf(classId).map(manifestMember) };
  });
}

/** The manifest as committed: one member per line, so a change to one is a one-line diff. */
export function codeObjectManifestText(classes: readonly CodeObjectManifestClass[]): string {
  return `[\n${classes.map(({ members, ...rest }) =>
    `  {${JSON.stringify(rest).slice(1, -1)},"members":[${members.length > 0 ? `\n${members.map((member) => `    ${JSON.stringify(member)}`).join(",\n")}\n  ` : ""}]}`).join(",\n")}\n]\n`;
}
