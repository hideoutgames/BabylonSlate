import { useState } from "react";
import { afterEach, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import {
  normalizeShadowProjectSettings,
  normalizeShadowSettings,
  type ShadowOverrides,
} from "@haptic/core";
import { PropertyGrid } from "@haptic/editor-kit";
import { ShadowSettingsFields, shadowOverrideRows } from "./shadow-settings-fields";

// Base UI dispatches PointerEvent when activating its native switch input.
if (typeof window.PointerEvent === "undefined") {
  window.PointerEvent = MouseEvent as unknown as typeof PointerEvent;
}

afterEach(cleanup);

/** The Scene Inspector's Shadows rows over `inherited`; `written` collects the overrides each edit stores. */
function SceneFields({ inherited = { distance: 200 }, initial = {}, written = [] }: {
  inherited?: Parameters<typeof normalizeShadowSettings>[0]; initial?: ShadowOverrides; written?: ShadowOverrides[];
}) {
  const [overrides, setOverrides] = useState(initial);
  return <PropertyGrid rows={shadowOverrideRows({
    inherited: normalizeShadowSettings(inherited),
    overrides,
    onChange: (next) => { written.push(next); setOverrides(next); },
  })} />;
}
const row = (key: string) => screen.getByTestId(`property-row-scene-shadow-${key}`);
const greyed = (key: string) => row(key).hasAttribute("data-inherited");
/** A row's Reset, offered only while the Scene overrides it. */
const resetOf = (key: string) => {
  const button = within(row(key)).getByRole<HTMLButtonElement>("button", { name: /^Reset / });
  return button.disabled ? null : button;
};

function BudgetFields() {
  return <SceneFields inherited={{ localLightMode: "auto" }} initial={{ maxLocalLights: 16, localLightMode: "manual" }} />;
}

it("preserves the manual count across Auto, reset and shadow disablement", async () => {
  render(<BudgetFields />);
  const count = () => screen.queryByLabelText("Local Shadow Light Budget");
  await waitFor(() => expect(count()).toHaveProperty("value", "16"));
  fireEvent.click(screen.getByLabelText("Local Shadow Budget Mode"));
  const automatic = await screen.findByRole("option", { name: "Auto" });
  fireEvent.pointerDown(automatic);
  fireEvent.click(automatic);
  await waitFor(() => expect(count()).toBeNull());
  fireEvent.click(screen.getByLabelText("Local Shadow Budget Mode"));
  const manual = await screen.findByRole("option", { name: "Manual" });
  fireEvent.pointerDown(manual);
  fireEvent.click(manual);
  await waitFor(() => expect(count()).toHaveProperty("value", "16"));
  fireEvent.click(screen.getByRole("checkbox", { name: "Shadows Enabled" }));
  await waitFor(() => expect(count()).toBeNull());
  expect(screen.queryByLabelText("Local Shadow Budget Mode")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Reset Shadows Enabled" }));
  await waitFor(() => expect(count()).toHaveProperty("value", "16"));
  fireEvent.click(screen.getByRole("button", { name: "Reset Local Shadow Budget Mode" }));
  await waitFor(() => expect(count()).toBeNull());
  expect(greyed("localLightMode")).toBe(true);
});
it("follows this device's live shadow distance until a scene sets its own, and again after Reset", () => {
  const view = render(<SceneFields />);
  const distance = () => screen.getByLabelText<HTMLInputElement>("Shadow Distance");
  // It follows, and is edited in place: no Override first, and no text that says so.
  expect(distance().disabled).toBe(false);
  expect(distance().value).toBe("200");
  expect(greyed("distance")).toBe(true);
  expect(resetOf("distance")).toBeNull();
  fireEvent.change(distance(), { target: { value: "7500" } });
  fireEvent.blur(distance());
  view.rerender(<SceneFields inherited={{ distance: 350 }} />);
  expect(distance().value).toBe("7500");
  expect(greyed("distance")).toBe(false);
  // Only the edited setting is the scene's.
  expect(greyed("normalBias")).toBe(true);
  expect(view.container.textContent).not.toMatch(/overrid|inherit|setting/i);
  fireEvent.click(resetOf("distance")!);
  expect(distance().value).toBe("350");
  expect(greyed("distance")).toBe(true);
});
it("keeps a scene's value that equals the inherited one as its own", () => {
  const view = render(<SceneFields inherited={{ distance: 500 }} initial={{ distance: 500 }} />);
  expect(greyed("distance")).toBe(false);
  expect(resetOf("distance")).not.toBeNull();
  view.rerender(<SceneFields inherited={{ distance: 200 }} />);
  expect(screen.getByLabelText<HTMLInputElement>("Shadow Distance").value).toBe("500");
});
it("offers an 8192 Directional Map Size only, which makes the project's level Custom", async () => {
  const written: ShadowOverrides[] = [];
  function Fields() {
    const [project, setProject] = useState(() => normalizeShadowSettings({ profile: "ultra" }));
    return <ShadowSettingsFields device={project}
      onChange={(next) => { written.push(next); setProject(normalizeShadowSettings(next)); }} />;
  }
  render(<Fields />);
  const listed = async () => (await screen.findAllByRole("option")).map((option) => option.textContent);
  fireEvent.click(screen.getByLabelText("Directional Map Size"));
  expect(await listed()).toEqual(["256", "512", "1024", "2048", "4096", "8192"]);
  const largest = screen.getByRole("option", { name: "8192" });
  fireEvent.pointerDown(largest);
  fireEvent.click(largest);
  await waitFor(() => expect(written.at(-1)).toMatchObject({ mapSize: 8192, preset: "custom" }));
  expect(normalizeShadowSettings(written.at(-1))).toMatchObject({ profile: "ultra", preset: "custom", mapSize: 8192 });
  expect(screen.getByLabelText("Directional Map Size").textContent).toMatch(/^8192/);
  await waitFor(() => expect(screen.queryAllByRole("option")).toEqual([]));
  fireEvent.click(screen.getByLabelText("Local Shadow Map Size"));
  expect(await listed()).toEqual(["256", "512", "1024", "2048", "4096"]);
});
it("writes a numeric First Cascade Detail of twice the map size, which makes High Custom", async () => {
  const written: ShadowOverrides[] = [];
  function Fields() {
    const [project, setProject] = useState(() => normalizeShadowSettings({ profile: "high" }));
    return <ShadowSettingsFields device={project}
      onChange={(next) => { written.push(next); setProject(normalizeShadowSettings(next)); }} />;
  }
  render(<Fields />);
  const field = () => screen.getByLabelText("First Cascade Detail");
  expect(field().textContent).toMatch(/^Map Size/);
  fireEvent.click(field());
  expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toEqual(["Map Size", "Twice Map Size"]);
  const twice = screen.getByRole("option", { name: "Twice Map Size" });
  fireEvent.pointerDown(twice);
  fireEvent.click(twice);
  await waitFor(() => expect(written.at(-1)).toMatchObject({ firstCascadeScale: 2, preset: "custom" }));
  expect(normalizeShadowSettings(written.at(-1))).toMatchObject({ profile: "high", preset: "custom", firstCascadeScale: 2 });
  expect(field().textContent).toMatch(/^Twice Map Size/);
});
it("overrides Screen-Space Shadows for a scene and shows the device's level until then", async () => {
  const written: ShadowOverrides[] = [];
  render(<SceneFields inherited={{ profile: "ultra" }} written={written} />);
  const field = () => screen.getByLabelText("Screen-Space Shadows");
  expect(field().textContent).toMatch(/^High/);
  expect(greyed("screenShadows")).toBe(true);
  fireEvent.click(field());
  const off = await screen.findByRole("option", { name: "Off" });
  fireEvent.pointerDown(off);
  fireEvent.click(off);
  await waitFor(() => expect(written.at(-1)).toEqual({ screenShadows: "off" }));
  expect(field().textContent).toMatch(/^Off/);
  expect(greyed("screenShadows")).toBe(false);
});
it("stores a scene's map sizes as numbers", async () => {
  const written: ShadowOverrides[] = [];
  render(<SceneFields inherited={{ profile: "high" }} written={written} />);
  fireEvent.click(screen.getByLabelText("Directional Map Size"));
  const size = await screen.findByRole("option", { name: "512" });
  fireEvent.pointerDown(size);
  fireEvent.click(size);
  await waitFor(() => expect(written.at(-1)).toEqual({ mapSize: 512 }));
});
it("switches Reflection Shadows for the project, which leaves its level Custom, and overrides them for a scene", async () => {
  const written: ShadowOverrides[] = [];
  function ProjectFields() {
    const [project, setProject] = useState(() => normalizeShadowSettings({ profile: "high" }));
    return <ShadowSettingsFields device={project}
      onChange={(next) => { written.push(next); setProject(normalizeShadowSettings(next)); }} />;
  }
  const view = render(<ProjectFields />);
  const toggle = () => screen.getByRole("switch", { name: "Reflection Shadows" });
  // High's own: off.
  expect(toggle().getAttribute("aria-checked")).toBe("false");
  fireEvent.click(toggle());
  await waitFor(() => expect(written.at(-1)).toMatchObject({ reflections: true, preset: "custom" }));
  expect(normalizeShadowSettings(written.at(-1))).toMatchObject({ profile: "high", preset: "custom", reflections: true });
  expect(toggle().getAttribute("aria-checked")).toBe("true");
  view.unmount();
  // A scene shows Ultra's (on) until it overrides it.
  written.length = 0;
  render(<SceneFields inherited={{ profile: "ultra" }} written={written} />);
  const box = () => screen.getByRole("checkbox", { name: "Reflection Shadows" });
  expect(box().getAttribute("aria-checked")).toBe("true");
  expect(greyed("reflections")).toBe(true);
  fireEvent.click(box());
  await waitFor(() => expect(written.at(-1)).toEqual({ reflections: false }));
  expect(box().getAttribute("aria-checked")).toBe("false");
});
it("edits the project's shadow defaults alone, with no level to make Custom", async () => {
  const written: ShadowOverrides[] = [];
  function ProjectFields() {
    const [project, setProject] = useState(() => normalizeShadowProjectSettings(undefined));
    return <ShadowSettingsFields project={project}
      onChange={(next) => { written.push(next); setProject(normalizeShadowProjectSettings(next)); }} />;
  }
  render(<ProjectFields />);
  expect(screen.getByTestId("project-shadow-settings")).toBeTruthy();
  expect(screen.queryByLabelText("Shadow Distance")).toBeNull();
  expect(screen.queryByLabelText("Shadow Filter Quality")).toBeNull();
  fireEvent.click(screen.getByLabelText("Shadow Filter"));
  const pcss = await screen.findByRole("option", { name: "Contact Hardening (PCSS)" });
  fireEvent.pointerDown(pcss);
  fireEvent.click(pcss);
  await waitFor(() => expect(written.at(-1)).toEqual({ filter: "pcss", softness: 0.05, autoBias: true, depthBias: 0.0001, normalBias: 0.5, fadeFraction: 0.1 }));
  fireEvent.click(screen.getByRole("switch", { name: "Automatic Shadow Bias" }));
  await waitFor(() => expect(written.at(-1)).toMatchObject({ filter: "pcss", autoBias: false }));
  expect(written.at(-1)).not.toHaveProperty("preset");
});
it("never writes the project's fields into this device's Shadows", () => {
  const written: ShadowOverrides[] = [];
  render(<ShadowSettingsFields device={normalizeShadowSettings({ profile: "high", filter: "pcss" })} onChange={(next) => written.push(next)} />);
  expect(screen.queryByLabelText("Shadow Filter")).toBeNull();
  fireEvent.click(screen.getByRole("switch", { name: "Reflection Shadows" }));
  expect(written.at(-1)).toMatchObject({ reflections: true, preset: "custom" });
  for (const key of ["filter", "softness", "autoBias", "depthBias", "normalBias", "fadeFraction"]) expect(written.at(-1)).not.toHaveProperty(key);
});
