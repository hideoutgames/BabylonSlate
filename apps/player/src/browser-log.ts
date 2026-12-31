import type { GameAssetIndexEntry } from "@haptic/exporter";
import { withNames } from "./asset-names";

const METHODS = { verbose: "debug", log: "log", warning: "warn", error: "error" } as const;

/**
 * Writes what the game logs and gets wrong to the browser's console: a game exported with the debugger has no Output Log
 * and no Session Report. What reached that console by itself is left out: a `console` line of the game's own code
 * (`captureConsoleLogs`) and an error the page threw (`native`).
 */
export function writeToBrowserConsole(
  command: { type: string } & Record<string, unknown>,
  assets: readonly GameAssetIndexEntry[],
  target: Pick<Console, "debug" | "log" | "warn" | "error"> = console,
): void {
  if (command.type === "diagnostic" ? command.logged === true : command.type !== "log" || command.native === true || command.category === "console") return;
  const method = METHODS[(command.severity ?? (command.type === "diagnostic" ? "error" : "log")) as keyof typeof METHODS] ?? "log";
  const category = typeof command.category === "string" && command.category ? `[${command.category}] ` : "";
  target[method](category + withNames(String(command.message ?? ""), { assets }));
}
