/**
 * The Engine API part of `haptic.d.ts` (`CodeIdeEngineApi`), from the node API the Code compile uses: loaded with
 * that API (never on the boot path) and built once a session. It waits for the shared idle build
 * (`scheduleCodeNodeApiBuild`), so the IDE files never build the API a second time.
 */
import { ASSET_TYPES } from "@haptic/core";
import { ENGINE_CODE_BASE_CLASSES } from "@haptic/object-model";
import { codeNodeApi, codeNodeApiMath, scheduleCodeNodeApiBuild } from "./code-api";
import { engineApiDeclarations, engineMemberDeclarations, type EngineMemberDeclaration } from "./code-api-declarations";
import { codeApiMembersOf } from "./code-api-members";
import type { CodeIdeEngineApi } from "./code-ide-types";

let built: CodeIdeEngineApi | null = null;

/** The declarations for the running engine's node API, now that it is built. */
export function codeIdeEngineApiNow(): CodeIdeEngineApi {
  if (built) return built;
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
  built = {
    declarations: engineApiDeclarations(codeNodeApi(), codeNodeApiMath(), ASSET_TYPES) + engineMemberDeclarations(byBase, ASSET_TYPES),
    memberBases: [...byBase.keys()],
    typeNames: [...new Set([...ASSET_TYPES, "Class", "TimerHandle"])],
  };
  return built;
}

/** The declarations, once the shared idle build of the node API has finished. */
export async function codeIdeEngineApi(): Promise<CodeIdeEngineApi> {
  await scheduleCodeNodeApiBuild();
  return codeIdeEngineApiNow();
}
