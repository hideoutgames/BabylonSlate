import { useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import {
  defaultScalabilitySettings,
  normalizeScalabilitySettings,
  normalizeShadowScalabilitySettings,
} from "@haptic/core";
import { RenderQualityFields } from "./render-quality-fields";
import { ShadowSettingsFields } from "./shadow-settings-fields";

if (typeof window.PointerEvent === "undefined")
  window.PointerEvent = MouseEvent as unknown as typeof PointerEvent;
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** This device's Scalability as Engine Settings saves and reloads it, starting at the default (Medium). */
function Fields() {
  const [settings, setSettings] = useState(defaultScalabilitySettings);
  const save: typeof setSettings = (next) =>
    setSettings((previous) =>
      normalizeScalabilitySettings(JSON.parse(JSON.stringify(typeof next === "function" ? next(previous) : next))),
    );
  return (
    <>
      <RenderQualityFields settings={settings} onChange={save} />
      <ShadowSettingsFields
        device={settings.shadows}
        onChange={(shadows) =>
          save({ ...settings, shadows: normalizeShadowScalabilitySettings(shadows) })
        }
      />
    </>
  );
}
async function select(label: string, option: string) {
  fireEvent.click(screen.getByLabelText(label));
  const item = await screen.findByRole("option", { name: option });
  fireEvent.pointerDown(item);
  fireEvent.click(item);
  await waitFor(() => expect(selected(label)).toBe(option));
}
function selected(label: string) {
  return screen
    .getByLabelText(label)
    .querySelector('[data-slot="select-value"]')?.textContent;
}

it("applies the local shadow count with each preset and makes its category Custom after an edit", async () => {
  render(<Fields />);
  await select("Local Shadow Budget Mode", "Manual");
  fireEvent.change(screen.getByLabelText("Local Shadow Light Budget"), {
    target: { value: "16" },
  });
  expect(selected("Shadows Quality")).toBe("Custom");
  expect(selected("Overall Quality")).toBe("Custom");
  await select("Overall Quality", "Low");
  expect(selected("Local Shadow Budget Mode")).toBe("Auto");
  expect(
    screen.getByText(/Current Auto Budget: 1 local shadow lights/),
  ).toBeTruthy();
  await select("Local Shadow Budget Mode", "Manual");
  expect(screen.getByLabelText("Local Shadow Light Budget")).toHaveProperty(
    "value",
    "1",
  );
  await select("Shadows Quality", "Medium");
  expect(
    screen.getByText(/Current Auto Budget: 2 local shadow lights/),
  ).toBeTruthy();
  expect(selected("Textures Quality")).toBe("Low");
}, 30_000);

it("keeps a manually matched tier Custom through saved normalization until explicitly reapplied", async () => {
  render(<Fields />);
  fireEvent.change(screen.getByLabelText("Texture Anisotropy"), {
    target: { value: "16" },
  });
  fireEvent.change(screen.getByLabelText("Texture Budget (MiB)"), {
    target: { value: "2048" },
  });
  expect(selected("Textures Quality")).toBe("Custom");
  expect(selected("Shadows Quality")).toBe("Medium");
  await select("Textures Quality", "Ultra");
  expect(screen.getByLabelText("Texture Anisotropy")).toHaveProperty(
    "value",
    "16",
  );
  fireEvent.change(screen.getByLabelText("Post-Processing Resolution Scale"), {
    target: { value: "0.8" },
  });
  expect(selected("Post-Processing Quality")).toBe("Custom");
  expect(selected("Textures Quality")).toBe("Ultra");
});

it("sets the level Materials are compiled for with the Materials level, or by hand, and leaves it when Textures are lowered", async () => {
  render(<Fields />);
  expect(selected("Quality Switch")).toBe("Medium");
  await select("Materials Quality", "High");
  expect(selected("Quality Switch")).toBe("High");
  await select("Textures Quality", "Low");
  expect([selected("Materials Quality"), selected("Quality Switch"), selected("Overall Quality")]).toEqual(["High", "High", "Custom"]);
  await select("Quality Switch", "Ultra");
  expect(selected("Materials Quality")).toBe("Custom");
  await select("Overall Quality", "Low");
  expect([selected("Materials Quality"), selected("Quality Switch")]).toEqual(["Low", "Low"]);
});

it("sets how many samples a Pixel Art game pixel is chosen from with the device's Resolution level, and by hand within 2 to 4", async () => {
  render(<Fields />);
  const samples = () => screen.getByLabelText<HTMLInputElement>("Pixel Art Samples").value;
  expect(samples()).toBe("3");
  await select("Resolution Quality", "Low");
  expect(samples()).toBe("2");
  await select("Resolution Quality", "Ultra");
  expect(samples()).toBe("4");
  fireEvent.change(screen.getByLabelText("Pixel Art Samples"), { target: { value: "3" } });
  expect(selected("Resolution Quality")).toBe("Custom");
  fireEvent.change(screen.getByLabelText("Pixel Art Samples"), { target: { value: "9" } });
  fireEvent.blur(screen.getByLabelText("Pixel Art Samples"));
  expect(samples()).toBe("4");
});

it("separates local illumination cost from shadow budgeting", async () => {
  render(<Fields />);
  await select("Lighting Quality", "Low");
  await select("Local Light Budget Mode", "Manual");
  fireEvent.change(screen.getByLabelText("Local Light Budget"), {
    target: { value: "32" },
  });
  expect(selected("Lighting Quality")).toBe("Custom");
  expect(screen.getByText(/32 local lights requested/)).toBeTruthy();
  expect(screen.queryByText(/Auto follows the \w+ target/)).toBeNull();
  expect(selected("Shadows Quality")).toBe("Medium");
  await select("Lighting Quality", "Medium");
  expect(screen.getByText(/32 local lights requested/)).toBeTruthy();
});

it("switches automatic LOD and scales its distances within the Geometry tier", async () => {
  render(<Fields />);
  expect(selected("Geometry Quality")).toBe("Medium");
  expect(screen.getByLabelText("LOD Distance Scale")).toHaveProperty("value", "1.25");
  fireEvent.click(screen.getByRole("switch", { name: "Auto LOD" }));
  expect(selected("Geometry Quality")).toBe("Custom");
  expect(selected("Overall Quality")).toBe("Custom");
  expect(screen.getByLabelText("LOD Distance Scale")).toHaveProperty("disabled", true);
  await select("Geometry Quality", "Low");
  expect(screen.getByRole("switch", { name: "Auto LOD" }).getAttribute("aria-checked")).toBe("true");
  expect(screen.getByLabelText("LOD Distance Scale")).toHaveProperty("value", "0.75");
  expect(selected("Textures Quality")).toBe("Medium");
});

it("shows no project-owned rows: Occlusion Culling and the shadow look are Project Settings", () => {
  render(<Fields />);
  for (const label of ["Occlusion Culling", "Shadow Filter", "Contact Hardening Size", "Automatic Shadow Bias", "Shadow Depth Bias", "Shadow Normal Bias", "Shadow Distance Fade", "Anti-Aliasing Method"])
    expect(screen.queryByLabelText(label), label).toBeNull();
  expect(screen.getByLabelText("Shadow Filter Quality")).toBeTruthy();
});

it("caps Mirror Reflections within the Geometry tier, with no cap at any tier", async () => {
  render(<Fields />);
  expect(selected("Mirror Reflections")).toBe("Everything");
  await select("Mirror Reflections", "Moving Actors");
  expect(selected("Mirror Reflections")).toBe("Moving Actors");
  expect(selected("Geometry Quality")).toBe("Custom");
  await select("Mirror Reflections", "Environment");
  expect(selected("Mirror Reflections")).toBe("Environment");
  for (const tier of ["Low", "Medium", "High", "Ultra"]) {
    await select("Geometry Quality", tier);
    expect(selected("Mirror Reflections")).toBe("Everything");
  }
}, 30_000);

it("edits Water quality within its tier and disables rows whose feature is off", async () => {
  render(<Fields />);
  expect(selected("Water Quality")).toBe("Medium");
  await select("Water Quality", "High");
  expect(selected("Water Reflections")).toBe("Planar");
  expect(screen.getByLabelText("Reflection Steps")).toHaveProperty("disabled", false);
  expect(screen.getByLabelText("Planar Resolution")).toHaveProperty("disabled", false);
  fireEvent.click(screen.getByRole("switch", { name: "Water Refraction" }));
  expect(selected("Water Quality")).toBe("Custom");
  expect(selected("Overall Quality")).toBe("Custom");
  expect(screen.getByLabelText("Refraction Resolution")).toHaveProperty("disabled", false);
  await select("Water Reflections", "Sky Only");
  expect(screen.getByLabelText("Reflection Steps")).toHaveProperty("disabled", true);
  expect(screen.getByLabelText("Refraction Resolution")).toHaveProperty("disabled", true);
  await select("Water Quality", "Medium");
  expect(selected("Water Shading Detail")).toBe("Medium");
  expect(screen.getByRole("switch", { name: "Water Refraction" }).getAttribute("aria-checked")).toBe("true");
  expect(screen.getByLabelText("Refraction Resolution")).toHaveProperty("disabled", false);
  expect(screen.getByLabelText("Refraction Resolution")).toHaveProperty("value", "0.5");
  expect(selected("Water Reflections")).toBe("Screen Space");
  expect(screen.getByLabelText("Reflection Steps")).toHaveProperty("disabled", false);
  expect(screen.getByLabelText("Reflection Steps")).toHaveProperty("value", "8");
  expect(screen.getByLabelText("Planar Resolution")).toHaveProperty("disabled", true);
  expect(screen.getByLabelText("Water Mesh Density")).toHaveProperty("value", "0.5");
  expect(screen.getByLabelText("FFT Cascades")).toHaveProperty("value", "3");
  // Low draws water with no scene copy and Sky Only reflections, so their rows are disabled.
  await select("Water Quality", "Low");
  expect(selected("Water Shading Detail")).toBe("Low");
  expect(screen.getByRole("switch", { name: "Water Refraction" }).getAttribute("aria-checked")).toBe("false");
  expect(screen.getByLabelText("Refraction Resolution")).toHaveProperty("disabled", true);
  expect(selected("Water Reflections")).toBe("Sky Only");
  expect(screen.getByLabelText("Reflection Steps")).toHaveProperty("disabled", true);
  expect(screen.getByLabelText("Water Mesh Density")).toHaveProperty("value", "0.5");
  expect(screen.getByLabelText("FFT Cascades")).toHaveProperty("value", "2");
  expect(selected("Geometry Quality")).toBe("Medium");
}, 30_000);

it("allows screen-space effects per Post-Processing tier and keeps a manual allowance Custom", async () => {
  render(<Fields />);
  const allowed = (name: string) => screen.getByRole("switch", { name }).getAttribute("aria-checked");
  expect(selected("Post-Processing Quality")).toBe("Medium");
  await select("Post-Processing Quality", "High");
  expect([allowed("Allow Reflections"), allowed("Allow Volumetric Lighting")]).toEqual(["true", "true"]);
  await select("Post-Processing Quality", "Medium");
  expect([allowed("Allow Ambient Occlusion"), allowed("Allow Reflections"), allowed("Allow Volumetric Lighting")])
    .toEqual(["true", "true", "false"]);
  fireEvent.click(screen.getByRole("switch", { name: "Allow Volumetric Lighting" }));
  expect(allowed("Allow Volumetric Lighting")).toBe("true");
  expect(selected("Post-Processing Quality")).toBe("Custom");
  expect(selected("Textures Quality")).toBe("Medium");
});

it("shows each Post-Processing tier's effect detail and keeps a manual detail Custom", async () => {
  render(<Fields />);
  const details = () => [selected("Ambient Occlusion Detail"), selected("Volumetric Detail"), selected("Anti-Aliasing Quality")];
  expect(details()).toEqual(["Reduced", "Reduced", "Medium"]);
  await select("Post-Processing Quality", "High");
  expect(details()).toEqual(["Reduced", "Reduced", "High"]);
  await select("Post-Processing Quality", "Ultra");
  expect(details()).toEqual(["Full", "Reduced", "High"]);
  await select("Volumetric Detail", "Full");
  expect(details()).toEqual(["Full", "Full", "High"]);
  expect(selected("Post-Processing Quality")).toBe("Custom");
  await select("Post-Processing Quality", "Low");
  expect(details()).toEqual(["Reduced", "Reduced", "Low"]);
  await select("Anti-Aliasing Quality", "High");
  expect(selected("Post-Processing Quality")).toBe("Custom");
}, 30_000);

it.each([
  ["desktop", "Mozilla/5.0 (Windows NT 10.0; Win64; x64)"],
  ["tablet", "Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X)"],
])("resets a field to its group's level, and the group to Medium, where a %s starts too", async (_device, userAgent) => {
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue(userAgent);
  render(<Fields />);
  expect(screen.queryAllByRole("button", { name: /^Reset / })).toHaveLength(0);
  await select("Water Quality", "Low");
  // A level is one change: its fields match it, so only the levels can be reset.
  const resets = () => screen.queryAllByRole("button", { name: /^Reset / }).map((button) => button.getAttribute("aria-label"));
  expect(resets()).toEqual(["Reset Overall Quality", "Reset Water Quality"]);
  const density = screen.getByLabelText("Water Mesh Density");
  fireEvent.change(density, { target: { value: "1" } });
  fireEvent.blur(density);
  expect(selected("Water Quality")).toBe("Custom");
  fireEvent.click(screen.getByRole("button", { name: "Reset Water Mesh Density" }));
  expect(selected("Water Quality")).toBe("Low");
  fireEvent.click(screen.getByRole("button", { name: "Reset Water Quality" }));
  expect(selected("Overall Quality")).toBe("Medium");
  expect(resets()).toEqual([]);
});

it("resets a shadow field to its level", async () => {
  render(<Fields />);
  const cascades = screen.getByLabelText("Shadow Cascades");
  fireEvent.change(cascades, { target: { value: "1" } });
  fireEvent.blur(cascades);
  expect(selected("Shadows Quality")).toBe("Custom");
  fireEvent.click(screen.getByRole("button", { name: "Reset Shadow Cascades" }));
  expect(selected("Shadows Quality")).toBe("Medium");
  expect(cascades).toHaveProperty("value", "4");
});
