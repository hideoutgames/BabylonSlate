import { afterEach, expect, it } from "vitest";
import { forgetSettingsPlaces, rememberSettingsPlace, rememberedSettingsPlace, settingsPlaceOwner } from "./settings-places";

afterEach(forgetSettingsPlaces);

it("keeps Engine Settings' place whichever project is open, and one place per project", () => {
  rememberSettingsPlace(settingsPlaceOwner("engine", null), { page: "viewport", scrollTop: 40 });
  rememberSettingsPlace(settingsPlaceOwner("project", "a"), { page: "physics", scrollTop: 0 });

  expect(rememberedSettingsPlace(settingsPlaceOwner("engine", "a"))).toEqual({ page: "viewport", scrollTop: 40 });
  expect(rememberedSettingsPlace(settingsPlaceOwner("project", "a"))).toEqual({ page: "physics", scrollTop: 0 });
  expect(rememberedSettingsPlace(settingsPlaceOwner("project", "b"))).toBeUndefined();
});

it("holds the last place, and none once forgotten", () => {
  const owner = settingsPlaceOwner("project", "a");
  rememberSettingsPlace(owner, { page: "physics", scrollTop: 10 });
  rememberSettingsPlace(owner, { page: "audio", scrollTop: 0 });
  expect(rememberedSettingsPlace(owner)).toEqual({ page: "audio", scrollTop: 0 });
  forgetSettingsPlaces();
  expect(rememberedSettingsPlace(owner)).toBeUndefined();
});
