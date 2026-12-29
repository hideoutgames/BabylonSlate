import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PIN_COLOR_VAR } from "@haptic/ui/lib/data-types";
import { defaultEngineSettings } from "@haptic/vfs";
import {
  BUILT_IN_EDITOR_THEMES,
  DEFAULT_EDITOR_THEME_ID,
  editorThemeStylesheet,
  parseEditorThemeFile,
  resolveEditorTheme,
  serializeEditorTheme,
  setActiveThemeColor,
  THEME_COLOR_GROUPS,
  THEME_COLOR_KEYS,
} from "./editor-themes";

const defaultTheme = BUILT_IN_EDITOR_THEMES[0]!;

function oklchToHex(text: string): string | undefined {
  if (/^#[0-9a-f]{6}$/i.test(text)) return text.toLowerCase();
  const match = /^oklch\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*\)$/.exec(text);
  if (!match) return undefined;
  const [lightness, chroma, hue] = match.slice(1).map(Number) as [number, number, number];
  const a = chroma * Math.cos((hue * Math.PI) / 180);
  const b = chroma * Math.sin((hue * Math.PI) / 180);
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const linear = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
  return `#${linear
    .map((value) => {
      const clamped = Math.max(0, Math.min(1, value));
      const encoded = clamped <= 0.0031308 ? 12.92 * clamped : 1.055 * clamped ** (1 / 2.4) - 0.055;
      return Math.round(encoded * 255).toString(16).padStart(2, "0");
    })
    .join("")}`;
}

const channels = (hex: string) => [1, 3, 5].map((index) => parseInt(hex.slice(index, index + 2), 16)) as [number, number, number];

function luminance(hex: string): number {
  const [r, g, b] = channels(hex).map((channel) => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio of two `#rrggbb` colors. */
function contrast(a: string, b: string): number {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (high + 0.05) / (low + 0.05);
}

/** `top` at `alpha` over the opaque `under`, as a browser draws a tint: the color a pixel ends up with. */
function over(top: string, alpha: number, under: string): string {
  const below = channels(under);
  return `#${channels(top)
    .map((channel, index) => Math.round(channel * alpha + below[index]! * (1 - alpha)).toString(16).padStart(2, "0"))
    .join("")}`;
}

describe("editor themes", () => {
  it("keeps Haptic Dark in sync with the dark tokens it stands for", () => {
    const css = readFileSync(new URL("../../../../packages/ui/src/styles/tokens.css", import.meta.url), "utf8");
    const dark = css.slice(css.indexOf("\n.dark {"));
    const tokens = Object.fromEntries(
      [...dark.matchAll(/--([\w-]+):\s*([^;]+);/g)].map((match) => [match[1], match[2]!.trim()]),
    );
    for (const key of THEME_COLOR_KEYS) {
      expect(tokens[key], key).toBeDefined();
      expect(oklchToHex(tokens[key]!), key).toBe(defaultTheme.colors[key]);
    }
  });

  it("sets the color of every pin type, which would keep its dark color in a light theme otherwise", () => {
    const pins = Object.values(PIN_COLOR_VAR).map((value) => value.slice("var(--".length, -1));
    expect(THEME_COLOR_KEYS.filter((key) => key.startsWith("pin-")).sort()).toEqual([...pins].sort());
  });

  it("lists every theme color in exactly one Style group", () => {
    const grouped = THEME_COLOR_GROUPS.flatMap((group) => group.colors.map((color) => color.key));
    expect([...grouped].sort()).toEqual([...THEME_COLOR_KEYS].sort());
  });

  it("forks a built-in theme on the first edit and edits the fork afterwards", () => {
    const settings = defaultEngineSettings();
    expect(setActiveThemeColor(settings, "background", "#102030")).toEqual({ forkedName: "Haptic Dark Copy" });
    expect(setActiveThemeColor(settings, "card", "#203040")).toEqual({});

    expect(settings.customEditorThemes).toHaveLength(1);
    const [fork] = settings.customEditorThemes;
    expect(settings.editorTheme).toBe(fork!.id);
    expect(fork!.colors).toEqual({ background: "#102030", card: "#203040" });
    expect(resolveEditorTheme(DEFAULT_EDITOR_THEME_ID, settings.customEditorThemes).colors.background).toBe(
      defaultTheme.colors.background,
    );

    settings.editorTheme = DEFAULT_EDITOR_THEME_ID;
    expect(setActiveThemeColor(settings, "background", "#000000")).toEqual({ forkedName: "Haptic Dark Copy 2" });
  });

  it("ships readable built-in themes with distinct ids and names", () => {
    expect(new Set(BUILT_IN_EDITOR_THEMES.map((theme) => theme.id)).size).toBe(BUILT_IN_EDITOR_THEMES.length);
    expect(new Set(BUILT_IN_EDITOR_THEMES.map((theme) => theme.name)).size).toBe(BUILT_IN_EDITOR_THEMES.length);
    for (const { name, colors } of BUILT_IN_EDITOR_THEMES) {
      for (const key of THEME_COLOR_KEYS) expect(colors[key], `${name} ${key}`).toMatch(/^#[0-9a-f]{6}$/);
      expect(contrast(colors.foreground, colors.card), `${name} text`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(colors["muted-foreground"], colors.card), `${name} muted text`).toBeGreaterThanOrEqual(3);
      expect(contrast(colors["primary-foreground"], colors.primary), `${name} primary`).toBeGreaterThanOrEqual(4.5);
      // The code editor sits on the background: Rider's colors, moved just enough where a theme needs it.
      for (const key of THEME_COLOR_KEYS.filter((entry) => entry.startsWith("code-") && entry !== "code-bracket-match")) {
        expect(contrast(colors[key], colors.background), `${name} ${key}`).toBeGreaterThanOrEqual(key === "code-comment" ? 3 : 4.5);
      }
      for (const key of THEME_COLOR_KEYS.filter((entry) => entry.startsWith("node-") && entry !== "node-title-foreground")) {
        expect(contrast(colors["node-title-foreground"], colors[key]), `${name} ${key}`).toBeGreaterThanOrEqual(3);
      }
      // Pins and wires that are near white on dark themes turn dark on light ones.
      for (const key of ["pin-exec", "pin-pose", "pin-frame"] as const) {
        expect(contrast(colors[key], colors["graph-canvas"]), `${name} ${key}`).toBeGreaterThanOrEqual(4.5);
        expect(contrast(colors[key], colors["graph-node"]), `${name} ${key}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("gives Haptic White's focus ring, selection marks and status text their minimum contrast on what they are drawn on", () => {
    const white = BUILT_IN_EDITOR_THEMES.find((theme) => theme.id === "haptic-white")!.colors;
    const css = readFileSync(new URL("../../../../packages/ui/src/styles/tokens.css", import.meta.url), "utf8");
    // The active document tab's fill (`--chrome-tab-active`): the text color mixed into the frame.
    const tabShare = /--chrome-tab-active: color-mix\(in srgb, var\(--foreground\) (\d+)%, var\(--background\)\);/.exec(css.slice(css.indexOf("\n.dark {")));
    expect(tabShare).not.toBeNull();
    const activeTab = over(white.foreground, Number(tabShare![1]) / 100, white.background);
    const surfaces = ["popover", "sidebar", "panel-header", "card", "muted", "control", "graph-node", "graph-canvas", "accent", "background", "secondary"] as const;
    // Tints lie on panels, menus and cards.
    const panels = ["popover", "sidebar", "card"] as const;
    const pairs: [label: string, mark: string, surface: string, minimum: number][] = [];
    for (const surface of surfaces) {
      // A focused control's line lies on its own fill and on the surface around it; a selected tile's, tool's, graph
      // node's or state's mark on its panel, chip or canvas. Lines and marks need 3:1.
      for (const key of ["ring", "selection", "graph-state-selected"] as const) pairs.push([`${key} on ${surface}`, white[key], white[surface], 3]);
      // Error and warning text (counts, validation messages, an invalid field's own text, the status bar) needs 4.5:1.
      for (const key of ["destructive", "warning"] as const) pairs.push([`${key} text on ${surface}`, white[key], white[surface], 4.5]);
    }
    pairs.push(["ring on the active document tab", white.ring, activeTab, 3]);
    for (const panel of panels) {
      // A selected tile is filled with 9% of the selection color under its line.
      pairs.push([`selection on a selected tile on ${panel}`, white.selection, over(white.selection, 0.09, white[panel]), 3]);
      // Log rows (6%, hovered 10%; 8%, hovered 12%), menu items (12%, 20%), notices (14%), badges and banners (20%; 15%).
      for (const percent of [6, 10, 12, 14, 20]) {
        pairs.push([`destructive text on its ${percent}% tint on ${panel}`, white.destructive, over(white.destructive, percent / 100, white[panel]), 4.5]);
      }
      for (const percent of [8, 10, 12, 15]) {
        pairs.push([`warning text on its ${percent}% tint on ${panel}`, white.warning, over(white.warning, percent / 100, white[panel]), 4.5]);
      }
    }
    // A pressed toolbar button and a picked autotile carry their mark on a tint of it.
    pairs.push(["selection on a pressed toolbar button", white.selection, over(white.selection, 0.2, white.sidebar), 3]);
    pairs.push(["graph-state-selected on its tint", white["graph-state-selected"], over(white["graph-state-selected"], 0.2, white.sidebar), 3]);
    // An alert's description is the error color at 90% on the card.
    pairs.push(["destructive alert description on card", over(white.destructive, 0.9, white.card), white.card, 4.5]);
    // A selected row is filled with the hover color and keeps the text color.
    pairs.push(["text on a selected row", white.foreground, white.accent, 4.5]);
    for (const [label, mark, surface, minimum] of pairs) expect(contrast(mark, surface), label).toBeGreaterThanOrEqual(minimum);
  });

  it("gives dark themes Rider Dark's code colors and light ones Rider Light's, adjusted only where they lack contrast", () => {
    const byId = (id: string) => BUILT_IN_EDITOR_THEMES.find((theme) => theme.id === id)!.colors;
    // Rider Dark reads on Dracula as it is.
    expect(byId("dracula")["code-keyword"]).toBe("#6c95eb");
    expect(byId("dracula")["code-function"]).toBe("#39cc9b");
    // Rider Light's keyword and comment read on Solarized Light as they are; its property color is darkened.
    expect(byId("solarized-light")["code-type"]).toBe("#6b2fba");
    expect(byId("solarized-light")["code-comment"]).toBe("#248700");
    expect(byId("solarized-light")["code-property"]).not.toBe("#0093a1");
    expect(byId("haptic-white")["code-text"]).toBe("#202020");
  });

  it("declares each theme light or dark so native controls and scrollbars follow it", () => {
    const scheme = (id: string) =>
      /color-scheme: (\w+);/.exec(editorThemeStylesheet(BUILT_IN_EDITOR_THEMES.find((theme) => theme.id === id)!.colors))?.[1];
    expect(BUILT_IN_EDITOR_THEMES.find((theme) => theme.id === "haptic-white")!.name).toBe("Haptic White");
    expect(scheme("haptic-white")).toBe("light");
    expect(scheme("solarized-light")).toBe("light");
    expect(scheme("dracula")).toBe("dark");
    // A custom theme over Haptic Dark says so too, whatever it changes.
    expect(editorThemeStylesheet({ ...defaultTheme.colors, sidebar: "#ffffff" })).toContain("color-scheme: dark;");
    expect(editorThemeStylesheet({ ...defaultTheme.colors, background: "#fafafa" })).toContain("color-scheme: light;");
  });

  it("falls back to Haptic Dark when the selected theme is gone", () => {
    expect(resolveEditorTheme("custom-missing", []).id).toBe(DEFAULT_EDITOR_THEME_ID);
  });

  it("overrides only changed colors, including nested dark scopes", () => {
    expect(editorThemeStylesheet(defaultTheme.colors)).toBe("");
    const css = editorThemeStylesheet({ ...defaultTheme.colors, sidebar: "#123456" });
    expect(css).toContain(":root .dark");
    expect(css).toContain("--sidebar: #123456;");
    expect(css).not.toContain("--background");
  });

  it("round-trips an exported theme", () => {
    const colors = { ...defaultTheme.colors, accent: "#abcdef" };
    const parsed = parseEditorThemeFile(serializeEditorTheme({ id: "custom-a", name: "Night", builtIn: false, colors }));
    expect(parsed).toEqual({ ok: true, name: "Night", colors });
  });

  it("imports partial themes over Haptic Dark and rejects other files", () => {
    const parsed = parseEditorThemeFile(
      JSON.stringify({ format: "haptic-editor-theme", version: 1, name: "Bits", colors: { card: "#ABCDEF", nope: "#000000", border: "red" } }),
    );
    expect(parsed).toEqual({ ok: true, name: "Bits", colors: { ...defaultTheme.colors, card: "#abcdef" } });
    expect(parseEditorThemeFile("{")).toEqual({ ok: false, error: "The file is not valid JSON." });
    expect(parseEditorThemeFile(JSON.stringify({ name: "x", colors: {} }))).toMatchObject({ ok: false });
    expect(
      parseEditorThemeFile(JSON.stringify({ format: "haptic-editor-theme", version: 2, colors: {} })),
    ).toEqual({ ok: false, error: "The theme was made by a newer version of Haptic." });
  });
});
