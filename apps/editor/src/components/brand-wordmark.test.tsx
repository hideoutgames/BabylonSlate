import { existsSync } from "node:fs";
import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { BrandWordmark } from "./brand-wordmark";

const settings = vi.hoisted(() => ({ editorTheme: "haptic-dark", customEditorThemes: [] }));
vi.mock("../context/app-settings-context", () => ({ useAppSettings: () => ({ settings }) }));

afterEach(cleanup);

it.each([
  ["haptic-dark", "HapticWordmark-DarkMode.png"],
  ["haptic-white", "HapticWordmark-LightMode.png"],
])("draws the wordmark in the ink the %s theme's background needs, from a file the app ships", (theme, file) => {
  settings.editorTheme = theme;
  const src = render(<BrandWordmark />).container.querySelector("img")!.getAttribute("src")!;
  expect(src).toBe(`/branding/${file}`);
  expect(existsSync(path.join(process.cwd(), "apps/editor/public", src))).toBe(true);
});
