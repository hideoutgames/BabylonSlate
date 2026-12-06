import { describe, expect, it } from "vitest";
import docsIndex from "virtual:haptic-docs-index";
import { ASSET_TYPES, ENGINE_COMPONENT_DESCRIPTORS } from "@haptic/core";
import type { DocsIndex } from "@haptic/build-config/docs-index-format";
import { ENGINE_CATEGORIES, PROJECT_CATEGORIES } from "./settings-catalog";
import {
  documentationHref,
  documentationLocation,
  documentationPageExists,
  documentationPathOf,
  GUIDE_OWNERS,
  GUIDE_PAGES,
  PANEL_PAGES,
  resolveDocumentationTarget,
  SETTINGS_PAGES,
  type DocumentationLocation,
} from "./documentation-targets";

const INDEX: DocsIndex = {
  nodes: { "class/Branch": { path: "/scripting/class/branch", summary: "Runs one of two outputs.", pins: {} } },
  components: { LightComponent: "/components/light" },
  assets: { Material: "/assets/material" },
  pages: {
    "/components/light": { title: "Light", anchors: { intensity: "intensity", "light type": "settings" } },
    "/assets/material": { title: "Material", anchors: { parameters: "parameters" } },
    "/scenes/actors": { title: "Actors", anchors: { "organise the outliner": "organise-the-outliner" } },
    "/editor/settings": { title: "Settings", anchors: { physics: "physics" } },
    "/physics/": { title: "Physics", anchors: { simulation: "simulation" } },
  },
};

describe("resolveDocumentationTarget", () => {
  it("finds nodes, components and asset types through the index and nothing for a user's own", () => {
    expect(resolveDocumentationTarget(INDEX, { kind: "node", graph: "script", nodeId: "Branch" })).toEqual({ path: "/scripting/class/branch" });
    expect(resolveDocumentationTarget(INDEX, { kind: "node", graph: "script", nodeId: "MyFunction" })).toBeNull();
    expect(resolveDocumentationTarget(INDEX, { kind: "component", classId: "LightComponent" })).toEqual({ path: "/components/light" });
    expect(resolveDocumentationTarget(INDEX, { kind: "component", classId: "Hero" })).toBeNull();
    expect(resolveDocumentationTarget(INDEX, { kind: "assetType", type: "Material" })).toEqual({ path: "/assets/material" });
    expect(resolveDocumentationTarget(INDEX, { kind: "assetType", type: "extension.x.y" })).toBeNull();
  });

  it("opens a property at its heading or settings row, else at the top of its owner's page", () => {
    const owner = { kind: "component", classId: "LightComponent" } as const;
    expect(resolveDocumentationTarget(INDEX, { kind: "property", owner, label: "Intensity" })).toEqual({ path: "/components/light", fragment: "intensity" });
    expect(resolveDocumentationTarget(INDEX, { kind: "property", owner, label: " Light Type " })).toEqual({ path: "/components/light", fragment: "settings" });
    expect(resolveDocumentationTarget(INDEX, { kind: "property", owner, label: "Unknown" })).toEqual({ path: "/components/light" });
    expect(resolveDocumentationTarget(INDEX, { kind: "property", owner: { kind: "component", classId: "Hero" }, label: "Speed" })).toBeNull();
  });

  it("opens a guide's rows at its section or a row's own section, never at a heading the label matches", () => {
    const index: DocsIndex = {
      ...INDEX,
      pages: {
        ...INDEX.pages,
        "/scenes/actors": { title: "Actors", anchors: { "edit in the inspector": "edit-in-the-inspector" } },
        "/scenes/scene-layers": {
          title: "Scene Layers",
          anchors: { size: "slot", slot: "slot", "size, size limits and size to content": "size-size-limits-and-size-to-content" },
        },
        "/scripting/tags": { title: "Tags", anchors: { "actor tags": "actor-tags" } },
      },
    };
    const actor = { kind: "guide", guide: "actor" } as const;
    expect(resolveDocumentationTarget(index, actor)).toEqual({ path: "/scenes/actors", fragment: "edit-in-the-inspector" });
    expect(resolveDocumentationTarget(index, { kind: "property", owner: actor, label: "Position" }))
      .toEqual({ path: "/scenes/actors", fragment: "edit-in-the-inspector" });
    expect(resolveDocumentationTarget(index, { kind: "property", owner: actor, label: "Tags" })).toEqual({ path: "/scripting/tags", fragment: "actor-tags" });
    expect(resolveDocumentationTarget(index, { kind: "property", owner: GUIDE_OWNERS.sceneLayerSize, label: "Size" }))
      .toEqual({ path: "/scenes/scene-layers", fragment: "size-size-limits-and-size-to-content" });
    // A guide page the index does not have documents nothing.
    expect(resolveDocumentationTarget(index, { kind: "property", owner: GUIDE_OWNERS.variable, label: "Name" })).toBeNull();
  });

  it("opens windows, falling back to their asset type, and settings pages at their sections", () => {
    expect(resolveDocumentationTarget(INDEX, { kind: "panel", id: "scene-outliner" })).toEqual({ path: "/scenes/actors", fragment: "organise-the-outliner" });
    expect(resolveDocumentationTarget(INDEX, { kind: "panel", id: "material-preview", assetType: "Material" })).toEqual({ path: "/assets/material" });
    expect(resolveDocumentationTarget(INDEX, { kind: "panel", id: "material-preview" })).toBeNull();
    expect(resolveDocumentationTarget(INDEX, { kind: "settings", scope: "project", page: "physics" })).toEqual({ path: "/physics/" });
    expect(resolveDocumentationTarget(INDEX, { kind: "settingsSection", scope: "project", page: "physics", section: "Simulation" }))
      .toEqual({ path: "/physics/", fragment: "simulation" });
    // A fragment the page does not have is dropped.
    expect(resolveDocumentationTarget(INDEX, { kind: "settings", scope: "project", page: "general" })).toEqual({ path: "/editor/settings" });
    expect(resolveDocumentationTarget(INDEX, { kind: "settings", scope: "engine", page: "nope" })).toBeNull();
  });
});

describe("documentation addresses", () => {
  it("keeps hrefs and maps frame URLs back to pages", () => {
    expect(documentationHref({ path: "/components/light", fragment: "intensity" })).toBe("/components/light#intensity");
    expect(documentationLocation("/components/light#intensity")).toEqual({ path: "/components/light", fragment: "intensity" });
    expect(documentationLocation("/editor/")).toEqual({ path: "/editor/" });
    expect(documentationPathOf("/docs/components/light.html", "/docs/")).toBe("/components/light");
    expect(documentationPathOf("/docs/editor/index.html", "/docs/")).toBe("/editor/");
    expect(documentationPathOf("/docs/", "/docs/")).toBe("/");
    expect(documentationPathOf("/elsewhere", "/docs/")).toBeNull();
  });
});

/** The bundled documentation covers what the editor offers it for. */
describe("documentation coverage", () => {
  const index = docsIndex;
  const exact = (location: DocumentationLocation) =>
    documentationPageExists(index, location.path) &&
    (!location.fragment || Object.values(index.pages[location.path]?.anchors ?? {}).includes(location.fragment));

  it("has a page for every engine component and built-in asset type", () => {
    const components = ENGINE_COMPONENT_DESCRIPTORS.map((row) => row.classId).filter((id) => !index.components[id]);
    expect(components, "add `component:` frontmatter to the component's page").toEqual([]);
    const assets = ASSET_TYPES.filter((type) => !index.assets[type]);
    expect(assets, "add `asset:` frontmatter to the asset type's page").toEqual([]);
  });

  it("names pages and headings that exist for every window and settings page", () => {
    const broken = [
      ...Object.entries(PANEL_PAGES).map(([id, location]) => [`panel ${id}`, location] as const),
      ...Object.entries(SETTINGS_PAGES.project).map(([id, location]) => [`project ${id}`, location] as const),
      ...Object.entries(SETTINGS_PAGES.engine).map(([id, location]) => [`engine ${id}`, location] as const),
      ...Object.entries(GUIDE_PAGES).flatMap(([guide, { location, rows = {} }]) => [
        [`guide ${guide}`, location] as const,
        ...Object.entries(rows).map(([row, at]) => [`guide ${guide} row ${row}`, at] as const),
      ]),
    ].filter(([, location]) => !exact(location)).map(([name]) => name);
    expect(broken).toEqual([]);
    expect(PROJECT_CATEGORIES.map((page) => page.id).filter((id) => !SETTINGS_PAGES.project[id])).toEqual([]);
    expect(ENGINE_CATEGORIES.map((page) => page.id).filter((id) => !SETTINGS_PAGES.engine[id])).toEqual([]);
  });
});
