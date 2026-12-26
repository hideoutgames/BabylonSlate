import { execFileSync } from "node:child_process";
import path from "node:path";

export type ProcessMemory = {
  pid: number;
  /** The process's physical footprint, in megabytes: what the system charges it, as an iPad's memory limit does. */
  footprintMb: number;
  /** Dirty megabytes by the kind of memory (`footprint`'s categories), those of 4 MB or more. */
  dirtyMb: Record<string, number>;
};

const UNIT_MB: Record<string, number> = { B: 1 / 1048576, KB: 1 / 1024, MB: 1, GB: 1024 };
const megabytes = (value: string, unit: string) => Math.round(Number(value) * UNIT_MB[unit]! * 10) / 10;

/**
 * Memory of the web content processes of the browser at `executable` (macOS only, else none), largest first. Memory
 * outside the JavaScript heap (ArrayBuffers, wasm, a worker's own heap) shows here and in no page API of WebKit.
 */
export function webContentMemory(executable: string): ProcessMemory[] {
  if (process.platform !== "darwin") return [];
  // ".../ms-playwright/<browser>-<revision>/..." holds every process of the browser under test and no other browser's.
  const root = executable.split(path.sep).findIndex((part) => part === "ms-playwright");
  const home = executable.split(path.sep).slice(0, root + 2).join(path.sep);
  return execFileSync("ps", ["-axo", "pid=,command="], { encoding: "utf8", maxBuffer: 1 << 26 })
    .split("\n")
    .flatMap((line) => {
      const [, pid, command] = /^\s*(\d+)\s+(.*)$/.exec(line) ?? [];
      if (!pid || !command?.includes(home)) return [];
      if (!command.includes("--type=renderer") && !command.includes("WebKit.WebContent")) return [];
      try {
        return [readFootprint(Number(pid))];
      } catch {
        return [];
      }
    })
    .sort((a, b) => b.footprintMb - a.footprintMb);
}

function readFootprint(pid: number): ProcessMemory {
  const text = execFileSync("footprint", [String(pid)], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  const total = /phys_footprint:\s*([\d.]+)\s*([KMG]?B)/.exec(text);
  if (!total) throw new Error(`footprint reported nothing for ${pid}`);
  const dirtyMb: Record<string, number> = {};
  for (const line of text.split("\n")) {
    const row = /^\s*([\d.]+) ([KMG]?B)\s+[\d.]+ [KMG]?B\s+[\d.]+ [KMG]?B\s+\d+\s+(.+?)\s*$/.exec(line);
    if (row && megabytes(row[1]!, row[2]!) >= 4) dirtyMb[row[3]!] = megabytes(row[1]!, row[2]!);
  }
  return { pid, footprintMb: megabytes(total[1]!, total[2]!), dirtyMb };
}
