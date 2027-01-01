/** Tests with a real DOM dependency, including transitive browser services. */
export const domLogicTests = [
  "apps/player/src/boot.test.ts",
  "apps/player/src/boot.frames.test.ts",
  "apps/player/src/boot.sources.test.ts",
  "apps/editor/src/services/play-session.frames.test.ts",
  "apps/editor/src/services/play-session.sources.test.ts",
  "apps/editor/src/lib/audio-preview.test.ts",
  "apps/editor/src/lib/journal-buffer.test.ts",
  "apps/editor/src/services/project-service.test.ts",
  "apps/editor/src/services/project-service.assets.test.ts",
  "apps/editor/src/services/edit-gesture-boundaries.test.ts",
  "apps/editor/src/services/input-capture.test.ts",
  "apps/editor/src/services/preview-diagnostics.test.ts",
  "apps/editor/src/lib/content-browser-helpers.test.ts",
  "apps/editor/src/lib/play-preview-aspect.test.ts",
  "apps/editor/src/lib/project-engine.test.ts",
  "apps/editor/src/lib/viewport-render-gate.test.ts",
  "apps/editor/src/components/markup-completion.test.ts",
  "apps/editor/src/shell/phone-dock-layout.test.ts",
  "apps/editor/src/shell/dock-window-close.test.ts",
  "packages/graph-ui/src/graph-connect.test.ts",
  "packages/graph-ui/src/graph-marquee.test.ts",
  "packages/graph-ui/src/graph-pan-drag.test.ts",
  "packages/graph-ui/src/graph-connect-auto-pan.test.ts",
  "packages/graph-ui/src/graph-touch-pinch.test.ts",
  "packages/graph-ui/src/graph-canvas-api.test.ts",
  "packages/graph-ui/src/run-flash.test.ts",
  "packages/vfs/src/web-adapter.test.ts",
  "packages/vfs/src/test-mode.test.ts",
  "packages/vfs/src/template-storage.test.ts",
  "packages/vfs/src/capacitor-audio-lifecycle.test.ts",
  "packages/vfs/src/capacitor-app-lifecycle.test.ts",
  "packages/vfs/src/app-settings.test.ts",
  "packages/vfs/src/import-picker.test.ts",
  "packages/vfs/src/save-file.test.ts",
];

/**
 * How long a unit test may take, unless it sets its own limit. The speed of CI's runners varies by up to five times
 * between two runs of the same test, so there it is longer: a limit close to a test's usual time fails at random.
 */
export function unitTestTimeout(env: Readonly<Record<string, string | undefined>> = process.env): number {
  return env.CI && env.CI !== "false" ? 15_000 : 5_000;
}
