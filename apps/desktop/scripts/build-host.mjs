import { build } from "esbuild";
import { cp, rm } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
const desktop = fileURLToPath(new URL("..", import.meta.url));
await build({
  absWorkingDir: desktop,
  entryPoints: ["src/main.ts", "src/preload.ts"],
  outdir: "dist/host",
  outExtension: { ".js": ".cjs" },
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  external: ["electron"],
  sourcemap: false,
});
// The Dock and window icon of an unpackaged run (a packaged app carries its own; `files:` leaves this out).
await cp(join(desktop, "build/icon.png"), join(desktop, "dist/host/icon.png"));
// The Android and iOS project templates the main process copies to build mobile games.
for (const template of ["android-game", "ios-game"]) {
  await rm(join(desktop, "dist/host", template), { recursive: true, force: true });
  await cp(join(desktop, template), join(desktop, "dist/host", template), { recursive: true });
}
