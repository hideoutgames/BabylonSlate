/**
 * The Engine API part of `haptic.d.ts` (`CodeIdeEngineApi`), from the node API the Code compile uses: loaded with
 * that API (never on the boot path) and built once a session. It waits for the shared idle build
 * (`scheduleCodeNodeApiBuild`) and the documentation index, so the IDE files never build the API a second time and
 * each function's JSDoc is its node page's summary and pin descriptions, as the editor's own tooltips and completions
 * read them.
 */
import { docsNodeKey, type DocsIndex } from "@haptic/build-config/docs-index-format";
import { ASSET_TYPES } from "@haptic/core";
import { codeEngineClassName, codeReferenceClasses, ENGINE_CODE_BASE_CLASSES, engineClassAncestry } from "@haptic/object-model";
import { codeNodeApi, codeNodeApiMath, scheduleCodeNodeApiBuild } from "./code-api";
import { engineApiDeclarations, engineMemberDeclarations, engineMemberLines, type EngineMemberDeclaration } from "./code-api-declarations";
import { codeApiMembersOf } from "./code-api-members";
import type { CodeIdeEngineApi } from "./code-ide-types";
import { loadDocumentationIndex } from "./documentation-index";

let built: { api: CodeIdeEngineApi; index: DocsIndex | null } | null = null;

/**
 * The declarations for the running engine's node API, now that it is built, with each function's node page from
 * `index` (without one, a function's JSDoc is its title).
 */
export function codeIdeEngineApiNow(index: DocsIndex | null = null): CodeIdeEngineApi {
  if (built && built.index === index) return built.api;
  const byBase = new Map<string, EngineMemberDeclaration[]>();
  const redeclared = new Map<string, readonly string[]>();
  // Each base, and each engine class only references have, by its name in Code; a component's class extends ActorComponent.
  const declared = new Map([...ENGINE_CODE_BASE_CLASSES, ...codeReferenceClasses()].map((id) => [codeEngineClassName(id), id]));
  for (const [name, classId] of declared) {
    // A member its parent's class declares is inherited: a generic one declared again is another type to TypeScript.
    // `Object` is JavaScript's own, which passes nothing on.
    const inherited = engineClassAncestry(classId).filter((id) => id !== classId && id !== "Object").flatMap((id) => codeApiMembersOf(id));
    const members = codeApiMembersOf(classId).filter((member) => !inherited.includes(member));
    // Its own function of an inherited name (a 2D Painter's Move to, an Actor's Move To) comes first; TypeScript takes
    // the class for its parent only when it has the parent's form as well.
    const both = members.flatMap((member) => {
      const parents = inherited.find((other) => other.name === member.name);
      return parents ? [...engineMemberLines(member, ASSET_TYPES), ...engineMemberLines(parents, ASSET_TYPES)] : [];
    });
    if (both.length > 0) redeclared.set(name, both);
    if (members.length > 0) byBase.set(name, [...members]);
  }
  const docs = index ? (fn: { id: string }) => index.nodes[docsNodeKey("script", fn.id)] : undefined;
  const api = {
    declarations: engineApiDeclarations(codeNodeApi(), codeNodeApiMath(), ASSET_TYPES, docs) + engineMemberDeclarations(byBase, ASSET_TYPES),
    memberBases: [...byBase.keys()],
    redeclared,
    typeNames: [...new Set([...ASSET_TYPES, "Class", "TimerHandle"])],
  };
  built = { api, index };
  return api;
}

/** The declarations, once the shared idle build of the node API has finished and the documentation index has loaded. */
export async function codeIdeEngineApi(): Promise<CodeIdeEngineApi> {
  const [, index] = await Promise.all([scheduleCodeNodeApiBuild(), loadDocumentationIndex().catch(() => null)]);
  return codeIdeEngineApiNow(index);
}
