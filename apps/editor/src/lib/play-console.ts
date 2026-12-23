import {
  createCommandRegistry,
  createUserCommand,
  type ConsoleCompletionContext,
  type RegisteredCommand,
} from "@haptic/debugger";
import type { ScriptBundleEntry } from "@haptic/bridge";
import { PROFILER_CONSOLE_COMMANDS } from "./profiler-console";

/** Built-in registry, the editor's Profiler commands, and user commands compiled from OnCommandRun graphs. */
export function playConsoleCommands(
  scripts: readonly ScriptBundleEntry[] = [],
): RegisteredCommand[] {
  const registry = createCommandRegistry({ includeDebug: true });
  for (const command of PROFILER_CONSOLE_COMMANDS) registry.register(command);
  for (const script of scripts) {
    if (!script.command) continue;
    registry.register(
      createUserCommand({
        ...script.command,
        run: () => ({ success: true, output: "" }),
      }),
    );
  }
  return [...registry.list()];
}

/** The names in order, trimmed, without empty ones or ones an earlier name matches in any letter case. */
function uniqueNames(values: ReadonlyArray<string | undefined>): string[] {
  const byKey = new Map<string, string>();
  for (const value of values) {
    const name = value?.trim();
    if (!name) continue;
    const key = name.toLowerCase();
    if (!byKey.has(key)) byKey.set(key, name);
  }
  return [...byKey.values()];
}

export function playConsoleCompletionContext(options: {
  commands: readonly RegisteredCommand[];
  sceneAssetGuid?: string;
  scene?: { name?: string };
  scenes?: ReadonlyArray<{ guid: string; scene: { name?: string } }>;
  inspectNodes?: ReadonlyArray<{
    kind: string;
    label: string;
    id: string;
  }>;
}): ConsoleCompletionContext {
  return {
    scenes: uniqueNames([
      options.scene?.name,
      options.sceneAssetGuid,
      ...(options.scenes ?? []).flatMap((entry) => [entry.scene.name, entry.guid]),
    ]),
    actors: uniqueNames(
      (options.inspectNodes ?? []).flatMap((node) => (node.kind === "actor" ? [node.label, node.id] : [])),
    ),
    commands: options.commands.map((command) => command.name),
  };
}

