import { EngineObject, isSceneAssetClassId, isSceneLayerAssetClassId } from "@haptic/object-model";
import type { ScriptHostServices } from "./script-host-services";

/** The diagnostic code of a script reading, writing or calling a destroyed object. */
export const DESTROYED_ACCESS_DIAGNOSTIC_CODE = "runtime.destroyedAccess";

/** The diagnostic code of a compiled node skipped because an object input it acts on was empty. */
export const NULL_ACCESS_DIAGNOSTIC_CODE = "runtime.nullAccess";

/**
 * One empty-input skip for the host to report: the compiled message, at the node that read the empty value; without
 * `location` the host finds the node on the stack.
 */
export interface NullAccess {
  message: string;
  location?: { assetGuid: string; graphId: string; nodeId: string };
}

/** The diagnostic code of a write to an engine object that set nothing: it has no such property, or no Code method runs. */
export const LOST_WRITE_DIAGNOSTIC_CODE = "runtime.lostWrite";

/** The diagnostic code of `ctx.callComponentFunction` with a name the component has no function of. */
export const UNKNOWN_COMPONENT_FUNCTION_DIAGNOSTIC_CODE = "runtime.unknownComponentFunction";

/** A call or write in Code that did nothing because the name in it is wrong. */
export interface CodeMistake {
  severity: "warning" | "error";
  code: string;
  message: string;
}

/** What a script did to a destroyed object: read or wrote a variable, or called a member. */
export type DestroyedAccessKind = "access" | "set" | "call";

/**
 * Where a compiled node touched its subject, and how: a frozen module-scope constant the node passes only when
 * the subject is destroyed.
 */
export interface ScriptAccessLocation {
  readonly assetGuid: string;
  readonly graphId: string;
  readonly nodeId: string;
  readonly kind: DestroyedAccessKind;
  readonly member: string;
}

/** One destroyed access for the host to report; without `location` the host finds the node on the stack. */
export interface DestroyedAccess {
  kind: DestroyedAccessKind;
  member: string;
  /** The destroyed object's class id: reports of one access dedupe on it. */
  classId: string;
  /** The destroyed object's class as messages name it (`destroyedClassName`). */
  className: string;
  location?: { assetGuid: string; graphId: string; nodeId: string };
}

/** A Class's name as the editor shows it, when the host knows one (a loaded Class or Prefab script's name). */
export type ClassDisplayName = (classId: string) => string | undefined;

/**
 * A destroyed object's class as a message names it: a Scene or Scene Layer by its kind, a Class or Prefab by its
 * display name, and an engine class, or a class without a known name, by its id.
 */
export function destroyedClassName(object: EngineObject, displayName: ClassDisplayName): string {
  if (isSceneAssetClassId(object.classId)) return "Scene";
  if (isSceneLayerAssetClassId(object.classId)) return "Scene Layer";
  return displayName(object.classId) ?? object.classId;
}

export function destroyedAccessMessage({ kind, member, className }: Pick<DestroyedAccess, "kind" | "member" | "className">): string {
  const tried = kind === "access" ? `read "${member}" of` : kind === "set" ? `set "${member}" on` : `call "${member}" on`;
  return `Tried to ${tried} a destroyed ${className}, so nothing happened. Check the object with Is Valid before using it.`;
}

/** Whether `target` is an engine object whose destruction finished: the one test a valid access pays. */
export function isReleasedObject(target: unknown): boolean {
  return target instanceof EngineObject && target.stateReleased;
}

/** Hands a null access to the host, which reports it once per node with a count; a host without a reporter logs it. */
export function reportNullAccess(services: Pick<ScriptHostServices, "log" | "reportNullAccess">, access: NullAccess): void {
  if (services.reportNullAccess) services.reportNullAccess(access);
  else services.log("error", "Script", access.message);
}

/** Hands a Code mistake to the host, which reports it once per line of code with a count; a host without a reporter logs it. */
export function reportCodeMistake(services: Pick<ScriptHostServices, "log" | "reportCodeMistake">, mistake: CodeMistake): void {
  if (services.reportCodeMistake) services.reportCodeMistake(mistake);
  else services.log(mistake.severity, "Script", mistake.message);
}

/** Hands a destroyed access to the host, which reports it once per node with a count; a host without a reporter logs it. */
export function reportDestroyedAccess(services: Pick<ScriptHostServices, "log" | "reportDestroyedAccess">, access: DestroyedAccess): void {
  if (services.reportDestroyedAccess) services.reportDestroyedAccess(access);
  else services.log("error", "Script", destroyedAccessMessage(access));
}

/**
 * A script call on `target` that `isReleasedObject` holds for: reported with no location, which the host finds on
 * the stack. The caller then returns its empty result.
 */
export function reportDestroyedTarget(
  services: Pick<ScriptHostServices, "log" | "reportDestroyedAccess">,
  displayName: ClassDisplayName,
  kind: DestroyedAccessKind,
  member: unknown,
  target: unknown,
): void {
  if (!(target instanceof EngineObject)) return;
  reportDestroyedAccess(services, {
    kind, member: String(member ?? ""), classId: target.classId, className: destroyedClassName(target, displayName),
  });
}
