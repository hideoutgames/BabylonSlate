import { afterEach, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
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
} from "@haptic/core";
import { humanizePropertyLabel } from "@haptic/editor-kit";
import {
  RENDERING_SETTINGS_SECTIONS,
  type RenderingProjectContext,
  type RenderingSceneContext,
  type RenderingSettingsSection,
} from "./rendering-settings-sections";
import { ShadowSettingsFields } from "./shadow-settings-fields";

afterEach(cleanup);

const on = <T extends object>(group: T) => ({ ...group, enabled: true });
// Every optional row showing: CEL mode, manual local shadows (this device's) and every effect on.
const projectRender = normalizeRenderProjectSettings({
  mode: "cel",
  shadows: { filter: "pcss", normalBias: 0.02 },
  environmentLighting: { enabled: true },
  cel: { outlinesEnabled: true, outlineDistanceFadeEnabled: true, specularEnabled: true },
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
  environmentRows: <label>Environment Source</label>,
  lutControl: (control) => <button type="button" id={control.id}>None</button>,
  lutName: () => "None",
};

function labels(node: ReactNode): string[] {
  const { container, unmount } = render(<>{node}</>);
  const found = [...container.querySelectorAll("label")].map((label) => label.textContent?.trim() ?? "").filter(Boolean);
  unmount();
  return found;
}

const overridable = RENDERING_SETTINGS_SECTIONS.filter((section) => section.scene).map((section) => [section.title, section] as const);

/**
 * Where a section's values are owned: Project Settings; for Shadows, this device's Engine Settings → Scalability and
 * then the project's shadow defaults, in the order a Scene shows them.
 */
function owner(section: RenderingSettingsSection): ReactNode {
  if (section.id !== "shadows") return section.project?.(projectContext);
  return <><ShadowSettingsFields device={deviceShadows} onChange={() => {}} />{section.project?.(projectContext)}</>;
}

it("lets a Scene override the Project Settings sections that carry scene overrides", () => {
  expect(overridable.map(([title]) => title)).toEqual(["Shadows", "Environment Lighting", "Post-Processing", "CEL Shading"]);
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

it("shows this device's Shadows and the project's shadow defaults behind a Scene's Shadows overrides", () => {
  const shadows = RENDERING_SETTINGS_SECTIONS.find((section) => section.id === "shadows")!;
  render(<>{shadows.scene!.render({ ...sceneContext, settings: { ...createDefaultSceneSettings(), shadowOverrides: { cascades: 2, normalBias: 0.5 } } })}</>);
  expect(screen.getByText("Device Setting: 321.")).toBeTruthy();
  expect(screen.getByText(`Scene Override · Device: ${deviceShadows.cascades}.`)).toBeTruthy();
  expect(screen.getAllByText("Reset to Device")).toHaveLength(1);
  // The project's fields inherit the project's defaults, not the device's.
  expect(screen.getByText("Project Setting: Contact Hardening (PCSS).")).toBeTruthy();
  expect(screen.getByText("Scene Override · Project: 0.02.")).toBeTruthy();
  expect(screen.getAllByText("Reset to Project")).toHaveLength(1);
});

it.each(overridable)("shows every %s field of its owner as a Scene override, in the same order", (_title, section) => {
  const project = labels(owner(section));
  const scene = labels(section.scene!.render(sceneContext));
  expect(project.length).toBeGreaterThan(3);
  // A Scene's own rows (Environment Source) may sit among them.
  expect(scene.filter((label) => project.includes(label))).toEqual(project);
});

it.each(overridable)("finds every %s field from the Scene Inspector's property filter", (_title, section) => {
  const searchable = humanizePropertyLabel(`${section.title} ${section.scene!.searchText}`).toLowerCase();
  // As the Inspector filters: the typed label and the searched text are both humanized.
  const missing = labels(owner(section)).filter((label) => !searchable.includes(humanizePropertyLabel(label).toLowerCase()));
  expect(missing).toEqual([]);
});
