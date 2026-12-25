import { existsSync } from "node:fs";
import { spawnSync } from "node:child_process";

const defaultDeveloperDir = "/Applications/Xcode_27.2.app/Contents/Developer";

export function resolveDeveloperDir() {
  if (process.env.DEVELOPER_DIR) {
    return process.env.DEVELOPER_DIR;
  }
  if (existsSync(defaultDeveloperDir)) {
    return defaultDeveloperDir;
  }

  const result = spawnSync("xcode-select", ["-p"], {
    encoding: "utf8",
  });
  if (result.error || result.status !== 0) {
    throw result.error ?? new Error(result.stderr || "xcode-select failed");
  }
  const selectedDeveloperDir = result.stdout.trim();
  if (!selectedDeveloperDir) {
    throw new Error("xcode-select returned an empty developer directory");
  }
  return selectedDeveloperDir;
}
