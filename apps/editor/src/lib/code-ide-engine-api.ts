/**
 * The Engine API part of `haptic.d.ts` (`CodeIdeEngineApi`), from the node API the Code compile uses: loaded with
 * that API (never on the boot path) and built once a session. It waits for the shared idle build
 * (`scheduleCodeNodeApiBuild`) and the documentation index, so the IDE files never build the API a second time and
 * each function's JSDoc is its node page's summary and pin descriptions, as the editor's own tooltips and completions
 * read them.
 */
import { docsNodeKey, type DocsIndex } from "@haptic/build-config/docs-index-format";
import { ASSET_TYPES } from "@haptic/core";
import { ENGINE_CODE_BASE_CLASSES } from "@haptic/object-model";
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
  for (const base of ENGINE_CODE_BASE_CLASSES) {
    const members = codeApiMembersOf(base);
    if (members.length === 0) continue;
    byBase.set(base, members.map((member) => ({
      name: member.name, kind: member.kind, async: member.async,
      ...(member.readOnly ? { readOnly: true } : {}),
      ...(member.fn ? { fn: member.fn } : {}),
      // A catalog variable's type id, as its Get node reads it ("float 'array'" in the member's detail).
      ...(member.kind === "property" ? { typeId: member.detail.split(" ")[0], ...(member.detail.includes(" ") ? { container: member.detail.split(" ")[1] } : {}) } : {}),
    })));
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
