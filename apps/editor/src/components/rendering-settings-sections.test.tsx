import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import {
  createDefaultSceneSettings,
  createEmptyProject,
  DEFAULT_RENDER_EFFECTS,
  defaultScalabilitySettings,
  normalizeRenderProjectSettings,
  normalizeShadowSettings,
  resolveRenderSettings,
  type ProjectDocument,
  type SceneSettings,
} from "@haptic/core";
import { humanizePropertyLabel } from "@haptic/editor-kit";
import {
  RENDERING_SETTINGS_SECTIONS,
  type RenderingProjectContext,
  type RenderingSceneContext,
  type RenderingSettingsSection,
} from "./rendering-settings-sections";
import { ShadowSettingsFields } from "./shadow-settings-fields";

// Base UI dispatches PointerEvent when activating its native switch input.
if (typeof window.PointerEvent === "undefined") {
  window.PointerEvent = MouseEvent as unknown as typeof PointerEvent;
}

afterEach(cleanup);

const on = <T extends object>(group: T) => ({ ...group, enabled: true });
// Every optional row showing: CEL mode, manual local shadows (this device's) and every effect on.
const projectRender = normalizeRenderProjectSettings({
  mode: "cel",
  shadows: { filter: "pcss", normalBias: 0.02 },
  environmentLighting: { enabled: true },
  cel: { outlinesEnabled: true, outlineDistanceFadeEnabled: true, specularEnabled: true },
  pixelArt: { enabled: true, outlinesEnabled: true, outlineDistanceFadeEnabled: true },
  effects: {
    ...DEFAULT_RENDER_EFFECTS,
    colorPipeline: { mode: "sceneLinear" },
    whiteBalance: on(DEFAULT_RENDER_EFFECTS.whiteBalance),
    vignette: on(DEFAULT_RENDER_EFFECTS.vignette),
    bloom: on(DEFAULT_RENDER_EFFECTS.bloom),
    upscaling: on(DEFAULT_RENDER_EFFECTS.upscaling),
    colorGrading: on(DEFAULT_RENDER_EFFECTS.colorGrading),
    ambientOcclusion: on(DEFAULT_RENDER_EFFECTS.ambientOcclusion),
    reflections: on(DEFAULT_RENDER_EFFECTS.reflections),
    volumetricLighting: on(DEFAULT_RENDER_EFFECTS.volumetricLighting),
  },
});
const deviceShadows = normalizeShadowSettings({ enabled: true, localLightMode: "manual", distance: 321 });
const renderSettings = resolveRenderSettings(projectRender, { ...defaultScalabilitySettings(), shadows: deviceShadows });

const projectContext: RenderingProjectContext = {
  projectDocument: { settings: { ...createEmptyProject("Test").settings, render: projectRender } } as ProjectDocument,
  render: projectRender,
  setRender: () => {},
  updateProjectSettings: () => {},
  assetRegistry: null,
  setLutPickerOpen: () => {},
};

const sceneContext: RenderingSceneContext = {
  render: renderSettings,
  settings: createDefaultSceneSettings(),
  setSettings: () => {},
  environmentRows: [{ id: "scene-environment-source", kind: "enum", label: "Environment Source", value: "none", options: [], onChange: () => {} }],
  lut: () => ({ onPick: () => {} }),
};

function labels(node: ReactNode): string[] {
  const { container, unmount } = render(<>{node}</>);
  const found = [...container.querySelectorAll("label")].map((label) => label.textContent?.trim() ?? "").filter(Boolean);
  unmount();
  return found;
}

const overridable = RENDERING_SETTINGS_SECTIONS.filter((section) => section.scene).map((section) => [section.title, section] as const);

/** What a Scene cannot override: bodies merge in the worker's water queries too, which know the project's distance alone. */
const PROJECT_ONLY: readonly string[] = ["Water Blend Distance"];

/**
 * Where a section's values are owned: Project Settings; for Shadows, this device's Engine Settings → Scalability and
 * then the project's shadow defaults, in the order a Scene shows them.
 */
function owner(section: RenderingSettingsSection): ReactNode {
  if (section.id !== "shadows") return section.project?.(projectContext);
  return <><ShadowSettingsFields device={deviceShadows} onChange={() => {}} />{section.project?.(projectContext)}</>;
}

it("lets a Scene override the Project Settings sections that carry scene overrides", () => {
  expect(overridable.map(([title]) => title)).toEqual(["Shadows", "Environment Lighting", "Post-Processing", "CEL Shading", "Pixel Art", "Water"]);
  expect(RENDERING_SETTINGS_SECTIONS.filter((section) => !section.project).map((section) => section.id)).toEqual([]);
});

it("keeps Scalability and the device's Shadows out of Project Settings → Rendering", () => {
  const ids = RENDERING_SETTINGS_SECTIONS.filter((section) => section.project).map((section) => section.id);
  expect(ids).not.toContain("scalability");
  const shadows = RENDERING_SETTINGS_SECTIONS.find((section) => section.id === "shadows")!;
  expect(labels(shadows.project!(projectContext))).toEqual([
    "Shadow Filter", "Contact Hardening Size", "Automatic Shadow Bias", "Shadow Depth Bias", "Shadow Normal Bias", "Shadow Distance Fade",
  ]);
  expect(labels(<ShadowSettingsFields device={deviceShadows} onChange={() => {}} />)).not.toContain("Shadow Filter");
});

it("follows this device's Shadows and the project's shadow defaults until a Scene overrides a field", () => {
  const shadows = RENDERING_SETTINGS_SECTIONS.find((section) => section.id === "shadows")!;
  const changed = vi.fn();
  render(<>{shadows.scene!.render({ ...sceneContext, setSettings: changed, settings: { ...createDefaultSceneSettings(), shadowOverrides: { cascades: 2, normalBias: 0.5 } } })}</>);
  const row = (key: string) => screen.getByTestId(`property-row-scene-shadow-${key}`);
  // The device's, and the project's (not the device's) for the fields the project owns.
  expect(screen.getByLabelText<HTMLInputElement>("Shadow Distance").value).toBe("321");
  expect(screen.getByLabelText("Shadow Filter").textContent).toContain("Contact Hardening (PCSS)");
  for (const key of ["distance", "filter"]) expect(row(key).hasAttribute("data-inherited")).toBe(true);
  for (const key of ["cascades", "normalBias"]) expect(row(key).hasAttribute("data-inherited")).toBe(false);
  expect(screen.getAllByRole<HTMLButtonElement>("button", { name: /^Reset / }).filter((button) => !button.disabled).map((button) => button.getAttribute("aria-label")))
    .toEqual(["Reset Shadow Cascades", "Reset Shadow Normal Bias"]);
  fireEvent.click(screen.getByRole("button", { name: "Reset Shadow Normal Bias" }));
  expect(changed.mock.lastCall![0].shadowOverrides).toEqual({ cascades: 2 });
});

/** The scene's Post-Processing rows, as the Scene Inspector draws them, over `effects`. */
function renderEffects(effects: Partial<typeof DEFAULT_RENDER_EFFECTS>, effectsOverrides: SceneSettings["effectsOverrides"]) {
  const changed = vi.fn();
  const section = RENDERING_SETTINGS_SECTIONS.find((entry) => entry.id === "postProcessing")!;
  render(<>{section.scene!.render({
    ...sceneContext, setSettings: changed,
    render: { ...renderSettings, effects: { ...DEFAULT_RENDER_EFFECTS, ...effects } },
    settings: { ...createDefaultSceneSettings(), effectsOverrides },
  })}</>);
  return () => changed.mock.lastCall![0].effectsOverrides as SceneSettings["effectsOverrides"];
}

it("overrides one Post-Processing field of a group and drops the group with its last override", () => {
  const stored = renderEffects({ bloom: on(DEFAULT_RENDER_EFFECTS.bloom) }, { bloom: { weight: 0.5 } });
  const row = (suffix: string) => screen.getByTestId(`property-row-scene-effects-${suffix}`);
  expect(row("bloom-weight").hasAttribute("data-inherited")).toBe(false);
  expect(row("bloom-threshold").hasAttribute("data-inherited")).toBe(true);
  fireEvent.change(screen.getByLabelText("Bloom Threshold"), { target: { value: "0.4" } });
  fireEvent.blur(screen.getByLabelText("Bloom Threshold"));
  expect(stored()).toEqual({ bloom: { weight: 0.5, threshold: 0.4 } });
  fireEvent.click(screen.getByRole("button", { name: "Reset Bloom Weight" }));
  expect(stored()).toEqual({});
});

it("picks Neutral tone mapping with a Scene's Scene Linear, whose rows are disabled until then", async () => {
  const stored = renderEffects({ toneMapping: "none" }, {});
  expect(screen.getByLabelText("Exposure")).toHaveProperty("disabled", true);
  fireEvent.click(screen.getByLabelText("Color Pipeline"));
  const linear = await screen.findByRole("option", { name: "Scene Linear" });
  fireEvent.pointerDown(linear);
  fireEvent.click(linear);
  await waitFor(() => expect(stored()).toEqual({ colorPipeline: { mode: "sceneLinear" }, toneMapping: "neutral" }));
});

it.each(overridable)("shows every %s field of its owner as a Scene override, in the same order", (_title, section) => {
  const project = labels(owner(section)).filter((label) => !PROJECT_ONLY.includes(label));
  const scene = labels(section.scene!.render(sceneContext));
  expect(project.length).toBeGreaterThan(1);
  // A Scene's own rows (Environment Source) may sit among them.
  expect(scene.filter((label) => project.includes(label))).toEqual(project);
});

it.each(overridable)("finds every %s field from the Scene Inspector's property filter", (_title, section) => {
  const searchable = humanizePropertyLabel(`${section.title} ${section.scene!.searchText}`).toLowerCase();
  // As the Inspector filters: the typed label and the searched text are both humanized.
  const missing = labels(owner(section))
    .filter((label) => !PROJECT_ONLY.includes(label) && !searchable.includes(humanizePropertyLabel(label).toLowerCase()));
  expect(missing).toEqual([]);
});
