import { expect, it } from "vitest";
import { applyScalabilityPatch, createEmptyProject, defaultScalabilitySettings, qualityPresetPatch, qualitySettingPatch, type ProjectSettings } from "@haptic/core";
import { diffProjectVersions, EMPTY_PROJECT_DIFF_LOOKUP } from "@haptic/assets/project-settings-diff";
import { PROJECT_SETTING_FIELDS } from "./settings-search";

/** `project.json` with this packaged Scalability. */
function manifest(exportScalability: ProjectSettings["exportScalability"]) {
  const { metadata, settings, scenes, graphs } = createEmptyProject("Game");
  return { bytes: new TextEncoder().encode(JSON.stringify({ guid: "guid", kind: "project", version: 1, metadata, settings: { ...settings, exportScalability }, scenes, graphs })), label: "main" };
}

it("names every packaged Scalability row of a project diff as its settings row does", () => {
  const custom = (["shadows", "resolution", "textures", "materials", "geometry", "water", "postprocessing", "lighting"] as const)
    .reduce((settings, group) => applyScalabilityPatch(settings, qualitySettingPatch(group, {})), applyScalabilityPatch(defaultScalabilitySettings(), qualityPresetPatch("low")));
  // Every group Custom against none: every field shows.
  const { view } = diffProjectVersions(manifest(null), manifest(custom), EMPTY_PROJECT_DIFF_LOOKUP);
  if (view.kind !== "properties") throw new Error("Project diffs are property views.");
  const labels = view.groups.find((group) => group.id === "export")!.rows
    .filter((row) => row.id.startsWith("exportScalability:")).map((row) => row.label.replace("Packaged Scalability › ", ""));
  // Overall Quality sets every group: the diff shows each group instead.
  const rows = PROJECT_SETTING_FIELDS.filter((field) => field.sectionId === "packagedScalability" && field.label !== "Overall Quality").map((field) => field.label);
  expect(labels.toSorted()).toEqual(rows.toSorted());
});
