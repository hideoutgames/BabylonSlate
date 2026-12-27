import { isStorageNotFound, type ProjectStorage } from "@haptic/core";
import type { ContentRoot, IndexedAsset } from "@haptic/assets";
import { codeIdeTypesInput, HAPTIC_DTS_FILE, hapticDts, headerComponents, IDE_TSCONFIG_FILE, ideTsconfig, type CodeIdeEngineApi } from "../lib/code-ide-types";
import { codeClassNameFromAsset } from "../lib/class-asset-lookup";
import { scriptContextMemberNames } from "../lib/code-completions";

async function readOptionalText(storage: ProjectStorage, path: string): Promise<string | null> {
  try {
    return await storage.readText(path);
  } catch (error) {
    if (isStorageNotFound(error)) return null;
    throw error;
  }
}

/**
 * Brings the project's IDE support files up to date: `haptic.d.ts` is written when its text differs
 * (the Code asset set, the engine's tables or its version changed), and `tsconfig.json` only when the
 * project has none, so a user's own is never touched. Ordinary project files, written at once (never
 * pending); returns the files written.
 */
export async function syncCodeIdeFiles(
  storage: ProjectStorage,
  assets: readonly IndexedAsset[],
  /** The asset's content root; an engine plugin's (its own storage) is outside the project folder. */
  rootOf: (asset: IndexedAsset) => ContentRoot | undefined = () => undefined,
  /** The Engine API's declarations (`codeIdeEngineApi`); without them `Engine` is `any`. */
  engineApi?: CodeIdeEngineApi,
): Promise<string[]> {
  const written: string[] = [];
  const listed = assets.filter((asset) => !asset.placeholder && asset.rootId !== "unresolved");
  const inProjectFolder = (asset: IndexedAsset) => !rootOf(asset)?.storage;
  const dts = hapticDts(codeIdeTypesInput(listed, scriptContextMemberNames(), (asset) => inProjectFolder(asset as IndexedAsset), engineApi));
  if (await readOptionalText(storage, HAPTIC_DTS_FILE) !== dts) {
    await storage.writeText(HAPTIC_DTS_FILE, dts);
    written.push(HAPTIC_DTS_FILE);
  }
  if (!(await storage.exists(IDE_TSCONFIG_FILE))) {
    await storage.writeText(IDE_TSCONFIG_FILE, ideTsconfig());
    written.push(IDE_TSCONFIG_FILE);
  }
  return written;
}

/**
 * What a set of assets means for `haptic.d.ts`: its Code assets' paths, class names and parents (a Function Library is
 * declared as its library), project and plugin roots alike, and, with any Code asset, each graph Class's parent, functions,
 * variables, Event Dispatchers, custom events and components, each Script Interface's name and functions, and each Enum's members and Structure's
 * fields, which it declares. Empty without Code assets.
 */
export function codeIdeFilesKey(assets: readonly IndexedAsset[]): string {
  const code = assets.filter((asset) => asset.header.type === "Code" && !asset.placeholder)
    .map((asset) => `${asset.rootId}:${asset.path}:${asset.header.parentClass ?? ""}:${codeClassNameFromAsset(asset)}`).sort();
  if (code.length === 0) return "";
  const graphClasses = assets.filter((asset) => asset.header.type === "Class" && !asset.placeholder).map((asset) =>
    `${asset.path}:${JSON.stringify([asset.header.parentClass ?? null, asset.header.payload?.functions ?? [], asset.header.payload?.variables ?? [], asset.header.payload?.dispatchers ?? [], asset.header.payload?.events ?? [],
      headerComponents(asset).map((component) => [component.id, component.classId, component.name ?? null])])}`).sort();
  const interfaces = assets.filter((asset) => asset.header.type === "ScriptInterface" && !asset.placeholder).map((asset) =>
    `${asset.path}:${JSON.stringify([asset.header.name, asset.header.payload?.methods ?? []])}`).sort();
  const types = assets.filter((asset) => (asset.header.type === "Enum" || asset.header.type === "Structure") && !asset.placeholder).map((asset) =>
    `${asset.path}:${JSON.stringify([asset.header.name, asset.header.guid ?? null, asset.header.payload?.members ?? asset.header.payload?.fields ?? []])}`).sort();
  return [...code, ...graphClasses, ...interfaces, ...types].join("\n");
}
