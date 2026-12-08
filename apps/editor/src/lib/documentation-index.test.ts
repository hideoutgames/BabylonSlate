import { describe, expect, it, vi } from "vitest";
import type { DocsIndex } from "@haptic/build-config/docs-index-format";
import { documentationGesture, documentationHost, documentationSelectionKey } from "./documentation-index";

const click = (init: Partial<MouseEvent>) => ({ button: 0, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, ...init });

const INDEX: DocsIndex = {
  nodes: { "class/Branch": { path: "/scripting/class/branch", summary: "Runs one of two outputs.", pins: { "in:Condition": "Which output runs." }, sections: [] } },
  components: { LightComponent: "/components/light" },
  assets: {},
  pages: { "/components/light": { title: "Light", anchors: { intensity: "intensity" } } },
};

describe("documentationGesture", () => {
  it("matches the bound click chords, with Shift for another tab", () => {
    expect(documentationGesture(click({ altKey: true }), ["Alt+Click"], false)).toEqual({});
    expect(documentationGesture(click({ altKey: true, shiftKey: true }), ["Alt+Click"], false)).toEqual({ newTab: true });
    expect(documentationGesture(click({}), ["Alt+Click"], false)).toBeNull();
    expect(documentationGesture(click({ altKey: true, button: 2 }), ["Alt+Click"], false)).toBeNull();
    expect(documentationGesture(click({ ctrlKey: true, altKey: true }), ["Alt+Click"], false)).toBeNull();
    // Rebound, and unassigned.
    expect(documentationGesture(click({ metaKey: true }), ["Mod+Click"], true)).toEqual({});
    expect(documentationGesture(click({ altKey: true }), ["Mod+Click"], true)).toBeNull();
    expect(documentationGesture(click({ altKey: true }), [], false)).toBeNull();
  });
});

describe("documentationSelectionKey", () => {
  const press = (init: Partial<KeyboardEvent>) => ({ key: "F1", code: "F1", altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, ...init });
  it("matches the bound key chords, with Shift for another tab", () => {
    expect(documentationSelectionKey(press({}), ["F1"], false)).toEqual({});
    expect(documentationSelectionKey(press({ shiftKey: true }), ["F1"], false)).toEqual({ newTab: true });
    expect(documentationSelectionKey(press({ key: "F2", code: "F2" }), ["F1"], false)).toBeNull();
    expect(documentationSelectionKey(press({ ctrlKey: true }), ["F1"], false)).toBeNull();
    expect(documentationSelectionKey(press({}), [], false)).toBeNull();
    expect(documentationHost(INDEX).selectionKey(press({}))).toEqual({});
  });
});

describe("documentationHost", () => {
  it("opens resolved pages and reads node and pin descriptions from the index", () => {
    const openPage = vi.fn();
    const host = documentationHost(INDEX, openPage);
    expect(host.canOpen({ kind: "component", classId: "LightComponent" })).toBe(true);
    expect(host.canOpen({ kind: "component", classId: "Hero" })).toBe(false);
    host.open({ kind: "property", owner: { kind: "component", classId: "LightComponent" }, label: "Intensity" }, { newTab: true });
    expect(openPage).toHaveBeenCalledWith("/components/light#intensity", { newTab: true });
    host.open({ kind: "component", classId: "Hero" });
    expect(openPage).toHaveBeenCalledTimes(1);
    expect(host.nodeSummary("script", "Branch")).toBe("Runs one of two outputs.");
    expect(host.pinDescription("script", "Branch", "in", "Condition")).toBe("Which output runs.");
  });

  it("offers nothing before the index loads", () => {
    const host = documentationHost(null);
    expect(host.canOpen({ kind: "component", classId: "LightComponent" })).toBe(false);
    expect(host.nodeSummary("script", "Branch")).toBeUndefined();
  });
});
