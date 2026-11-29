import { isStorageNotFound, type ProjectStorage } from "@haptic/core";
import type { IndexedAsset } from "@haptic/assets";
import { codeIdeTypesInput, HAPTIC_DTS_FILE, hapticDts, IDE_TSCONFIG_FILE, ideTsconfig } from "../lib/code-ide-types";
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
export async function syncCodeIdeFiles(storage: ProjectStorage, assets: readonly IndexedAsset[]): Promise<string[]> {
  const written: string[] = [];
  const dts = hapticDts(codeIdeTypesInput(assets.filter((asset) => !asset.placeholder && asset.rootId !== "unresolved"), scriptContextMemberNames()));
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

/** What a set of assets means for `haptic.d.ts`: its Code assets' class ids and paths. */
export function codeIdeFilesKey(assets: readonly IndexedAsset[]): string {
  return assets.filter((asset) => asset.header.type === "Code").map((asset) => asset.path).sort().join("\n");
}
