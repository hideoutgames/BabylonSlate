/**
 * The Engine API part of `haptic.d.ts` (`CodeIdeEngineApi`), from the node API the Code compile uses: loaded with
 * that API (never on the boot path) and built once a session. It waits for the shared idle build
 * (`scheduleCodeNodeApiBuild`) and the documentation index, so the IDE files never build the API a second time and
 * each function's JSDoc is its node page's summary and pin descriptions, as the editor's own tooltips and completions
 * read them.
 */
import { docsNodeKey, type DocsIndex } from "@haptic/build-config/docs-index-format";
import { ASSET_TYPES } from "@haptic/core";
import { codeEngineClassName, codeReferenceClasses, ENGINE_CODE_BASE_CLASSES } from "@haptic/object-model";
import { codeNodeApi, codeNodeApiMath, scheduleCodeNodeApiBuild } from "./code-api";
import { engineApiDeclarations, engineMemberDeclarations, type EngineMemberDeclaration } from "./code-api-declarations";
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
  // Each base, and each engine class only references have, by its name in Code; a component's class extends ActorComponent.
  const declared = new Map([...ENGINE_CODE_BASE_CLASSES, ...codeReferenceClasses()].map((id) => [codeEngineClassName(id), id]));
  for (const [name, classId] of declared) {
    const members = codeApiMembersOf(classId);
    if (members.length > 0) byBase.set(name, [...members]);
  }
  const docs = index ? (fn: { id: string }) => index.nodes[docsNodeKey("script", fn.id)] : undefined;
  const api = {
    declarations: engineApiDeclarations(codeNodeApi(), codeNodeApiMath(), ASSET_TYPES, docs) + engineMemberDeclarations(byBase, ASSET_TYPES),
    memberBases: [...byBase.keys()],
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
