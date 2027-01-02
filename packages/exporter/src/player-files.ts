import { evaluatePlatformCondition, platformSymbols, type BuildPlatform, type PhysicsWorldKind } from "@haptic/core";

/** The player build's list of platform module files and their conditions (`apps/player/vite-platform-modules.ts`). */
export const PLATFORM_MODULES_FILE = "platform-modules.json";

/** Files of platform modules mapped to their conditions; empty without a list. */
function platformModuleConditions(files: ReadonlyMap<string, Uint8Array>): Map<string, string> {
  const bytes = files.get(PLATFORM_MODULES_FILE) ?? files.get(`/${PLATFORM_MODULES_FILE}`);
  if (!bytes) return new Map();
  const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes));
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error(`${PLATFORM_MODULES_FILE} is not an object.`);
  return new Map(Object.entries(parsed).map(([file, condition]) => {
    if (typeof condition !== "string") throw new Error(`${PLATFORM_MODULES_FILE} gives ${file} no condition.`);
    return [file, condition];
  }));
}

/**
 * Drop editor-copy junk, the physics engines none of the game's `physicsWorlds` runs on (Havok 3D, Rapier 2D) and the
 * player's platform modules for other platforms, the builder of a Dynamic NavMesh when no Scene has one, and what only a Preview Build or a game with the debugger uses.
 */
export function selectPlayerRuntimeFiles(
  files: ReadonlyMap<string, Uint8Array>,
  options: { physicsWorlds: ReadonlySet<PhysicsWorldKind>; platform: BuildPlatform; dynamicNavMesh?: boolean; includePreviewDiagnostics?: boolean; bundleDebugger?: boolean },
): Map<string, Uint8Array> {
  const symbols = platformSymbols(options.platform, { editor: false });
  const platformModules = platformModuleConditions(files);
  const selected = new Map<string, Uint8Array>();
  for (const [path, bytes] of files) {
    const relative = path.replace(/^\/+/, "");
    if (relative === PLATFORM_MODULES_FILE) continue;
    const condition = platformModules.get(relative);
    if (condition !== undefined && !evaluatePlatformCondition(condition, symbols)) continue;
    if (relative === "player-preview-diagnostics.js" && !options.includePreviewDiagnostics) continue;
    if (relative === "player-debug-memory.js" && !options.bundleDebugger) continue;
    if (relative.endsWith("README.md") || relative.endsWith(".keep")) continue;
    if (!options.dynamicNavMesh && /(?:^|\/)navigation-(?:ground|dynamic)-[^/]*\.js$/.test(relative)) continue;
    if (!options.physicsWorlds.has("2d") && /rapier/i.test(relative)) continue;
    if (!options.physicsWorlds.has("3d") && /havok/i.test(relative)) continue;
    selected.set(relative, bytes);
  }
  return selected;
}
