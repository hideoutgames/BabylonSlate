/**
 * What a Code tab's completion knows about its class's parents, read from saved headers only (never an ancestor's
 * `.ts` file): the engine base's members and each Code ancestor's public methods and fields, nearest first.
 */
import { CODE_ASSET_TYPE, formatMemberName } from "@haptic/core";
import { walkAncestry } from "@haptic/editor-kit";
import { classIdFromClassAsset, classParentLookup, type ClassAssetRef } from "./class-asset-lookup";
import { codeEngineBaseOf, codeEngineMembersFor } from "./code-members";
import type { CodeAncestor, CodeAncestorField, CodeAncestorMethod, CodeParentMembers } from "./code-override-completions";

/**
 * The public methods a saved Code asset's header lists (`CodeHeaderMeta.codeMethods`). Its functions, by the names
 * graphs show them, say which are `async`.
 */
export function headerCodeMethods(asset: ClassAssetRef | undefined): CodeAncestorMethod[] {
  const methods = asset?.header.payload?.codeMethods;
  if (!Array.isArray(methods)) return [];
  const functions = asset?.header.payload?.functions;
  const waiting = new Set((Array.isArray(functions) ? functions as Array<{ name?: unknown; async?: unknown } | null> : [])
    .flatMap((fn) => fn?.async === true ? [fn.name] : []));
  return methods.filter((method): method is CodeAncestorMethod =>
    typeof method === "object" && method !== null && typeof (method as CodeAncestorMethod).name === "string" && Array.isArray((method as CodeAncestorMethod).params))
    .map((method) => waiting.has(formatMemberName(method.name)) ? { ...method, isAsync: true as const } : method);
}

/** The Event Dispatchers a saved Code asset's header lists, by the names graphs show them (`Died`). */
export function headerDispatcherNames(asset: ClassAssetRef | undefined): string[] {
  const dispatchers = asset?.header.payload?.dispatchers;
  return Array.isArray(dispatchers) ? dispatchers.flatMap((entry) => typeof (entry as { name?: unknown })?.name === "string" ? [(entry as { name: string }).name] : []) : [];
}

/** The public fields a saved Code asset's header lists (`CodeHeaderMeta.codeFields`). */
function headerCodeFields(asset: ClassAssetRef): CodeAncestorField[] {
  const fields = asset.header.payload?.codeFields;
  return Array.isArray(fields) ? fields.filter((field): field is CodeAncestorField =>
    typeof field === "object" && field !== null && typeof (field as CodeAncestorField).name === "string" && typeof (field as CodeAncestorField).annotation === "string") : [];
}

/** A saved Code ancestor: the class name its source declares (else its class id) and its public members. */
function headerCodeAncestor(asset: ClassAssetRef): CodeAncestor {
  const saved = asset.header.payload?.codeClassName;
  return {
    className: typeof saved === "string" && saved ? saved : classIdFromClassAsset(asset),
    methods: headerCodeMethods(asset),
    fields: headerCodeFields(asset),
  };
}

/**
 * The parents of a class of Parent `parentClass`, as `this.`, override and `super.` completion offer them: the engine
 * base's members, and its Code ancestors' from their saved headers, nearest first, up to the engine base.
 */
export function codeParentMembers(parentClass: string, assets: readonly ClassAssetRef[]): CodeParentMembers {
  const parentOf = classParentLookup(assets);
  const byClassId = new Map(assets.filter((entry) => entry.header.type === CODE_ASSET_TYPE).map((entry) => [classIdFromClassAsset(entry), entry]));
  const ancestors: CodeAncestor[] = [];
  for (const id of walkAncestry(parentClass, parentOf)) {
    const asset = byClassId.get(id);
    if (!asset) break;
    ancestors.push(headerCodeAncestor(asset));
  }
  return { members: codeEngineMembersFor(parentClass, parentOf), ancestors, engineBase: codeEngineBaseOf(parentClass, parentOf) };
}
