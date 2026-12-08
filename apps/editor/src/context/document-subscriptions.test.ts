import { describe, expect, it } from "vitest";
import { createDefaultScene } from "@haptic/core";
import { DocumentService } from "../services/document-service";
import type { ProjectService } from "../services/project-service";
import { DocumentSubscriptions } from "./document-subscriptions";

// A Scene mode change writes only the document's layout. Windows that read the document (the Outliner, the Inspector,
// the Viewport) must not re-render for it: the readers' key holds across a layout change, and the mode has its own
// snapshot. Tab strips still see the layout.

const project = {
  loadDocument: async () => createDefaultScene(),
  registry: null,
  registryGeneration: 0,
} as unknown as ProjectService;

async function openScene() {
  const service = new DocumentService();
  const id = await service.openDocument(project, { kind: "scene", path: "assets/Main.scene.hasset", label: "Main" });
  return { service, id, subscriptions: new DocumentSubscriptions(service) };
}

describe("DocumentSubscriptions", () => {
  it("keeps a document's reader key across a layout change and reports the new Scene mode", async () => {
    const { service, id, subscriptions } = await openScene();
    service.setLayout(id, { sceneMode: "design" });
    const key = subscriptions.documentKey(id);
    const tabs = subscriptions.tabsSnapshot();

    service.setLayout(id, { sceneMode: "timeline" });
    expect(subscriptions.documentKey(id)).toBe(key);
    expect(subscriptions.sceneMode(id)).toBe("timeline");
    service.setLayout(id, { sceneMode: "script" });
    expect(subscriptions.sceneMode(id)).toBe("script");
    // The tab list still changes: the docks read their layout from it.
    expect(subscriptions.tabsSnapshot()).not.toBe(tabs);
  });

  it("replaces the reader key when the content changes", async () => {
    const { service, id, subscriptions } = await openScene();
    const key = subscriptions.documentKey(id);
    service.replaceLoadedContent(id, { ...createDefaultScene(), actors: [] });
    const next = subscriptions.documentKey(id);
    expect(next).not.toBe(key);
    expect(next?.content).toEqual(expect.objectContaining({ actors: [] }));
  });
});
