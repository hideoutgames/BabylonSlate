import { useEffect, useReducer } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import type { DockviewApi, IDockviewPanelProps } from "dockview-react";
import { createDefaultScene } from "@haptic/core";
import { engineSettingsSchema, type createAppSettingsStore } from "@haptic/vfs";
import { DocumentService } from "../services/document-service";
import type { ProjectService } from "../services/project-service";
import { useDocumentDockLayouts } from "../context/use-document-dock-layouts";
import type { DocumentsOverrides } from "../testing/document-context-mock";
import type { DockviewSurface } from "../shell/dockview-surface";
import { SceneDocumentDocks } from "./document-workspace";

// A Scene mode change must not remount the Viewport window: its React content owns the viewport's Engine view and
// loaded scene, so a remount disposes both and runs a full blocking scene load. Every mode keeps its own windows and
// layout all the same.

const harness = vi.hoisted(() => ({
  lifecycle: [] as string[],
  actions: null as unknown,
}));

vi.mock("../context/document-context", async () =>
  (await import("../testing/document-context-mock")).documentContextMock(() => harness.actions as DocumentsOverrides));
vi.mock("../shell/panel-registry", async () => {
  const { listDockWindows } = await import("../shell/window-catalog");
  const { SCENE_MODES } = await import("../shell/scene-document-layout");
  const Window = ({ api }: IDockviewPanelProps) => {
    const id = api.id;
    useEffect(() => {
      harness.lifecycle.push(`mount ${id}`);
      return () => { harness.lifecycle.push(`unmount ${id}`); };
    }, [id]);
    return <div data-testid={`window:${id}`} />;
  };
  const components = SCENE_MODES.flatMap((sceneMode) => listDockWindows("scene", { sceneMode }).map((window) => window.component));
  return { panelComponents: Object.fromEntries(components.map((component) => [component, Window])) };
});

const project = {
  loadDocument: async () => createDefaultScene(),
  registry: null,
  registryGeneration: 0,
} as unknown as ProjectService;
const settingsStore = {
  load: async () => engineSettingsSchema.parse({}),
} as unknown as ReturnType<typeof createAppSettingsStore>;

afterEach(() => {
  cleanup();
  harness.lifecycle.length = 0;
  harness.actions = null;
  vi.restoreAllMocks();
});

async function mountScene(sceneMode: "design" | "script" = "design") {
  const documentService = new DocumentService();
  const id = await documentService.openDocument(project, { kind: "scene", path: "assets/Main.scene.hasset", label: "Main" });
  documentService.setLayout(id, { sceneMode });
  let layouts!: ReturnType<typeof useDocumentDockLayouts>;
  const registered: DockviewApi[] = [];
  function Harness() {
    const [, bump] = useReducer((value: number) => value + 1, 0);
    layouts = useDocumentDockLayouts({ documentService, projectService: project, settingsStore, bump });
    harness.actions = {
      captureLayoutForId: layouts.captureLayoutForId,
      unregisterDockviewApi: layouts.unregisterDockviewApi,
      // jsdom lays nothing out: give each new dock a real size, as the browser would.
      registerDockviewApi: (docId: string, api: DockviewApi, surface?: DockviewSurface) => {
        if (!registered.includes(api)) {
          registered.push(api);
          api.layout(1200, 800);
        }
        layouts.registerDockviewApi(docId, api, surface);
      },
    } satisfies DocumentsOverrides;
    return <SceneDocumentDocks id={id} layout={documentService.getDocument(id)?.layout ?? null} />;
  }
  render(<Harness />);
  const setMode = (mode: Parameters<typeof layouts.setSceneMode>[1]) => act(() => layouts.setSceneMode(id, mode));
  const open = (panelId: string) => layouts.isDockWindowOpen(panelId);
  return { setMode, open, registered, layouts: () => layouts, documentService, id };
}

describe("Scene mode docks", () => {
  it("relays one dock across the Viewport modes, keeping the Viewport mounted and each mode's own windows", async () => {
    const { setMode, open, registered } = await mountScene();
    const viewport = screen.getByTestId("window:viewport");
    expect(open("scene-assets")).toBe(true);
    act(() => registered[0]!.getPanel("scene-assets")!.api.close());

    setMode("landscape");
    expect(open("landscape-settings")).toBe(true);
    expect(open("scene-outliner")).toBe(false);
    setMode("foliage");
    expect(open("foliage-groups")).toBe(true);
    setMode("timeline");
    expect(open("timeline-clips")).toBe(true);
    setMode("design");

    // Design keeps the window closed there, and never gains a mode's windows.
    expect(open("scene-assets")).toBe(false);
    expect(open("scene-outliner")).toBe(true);
    expect(open("landscape-settings")).toBe(false);
    expect(registered).toHaveLength(1);
    expect(screen.getByTestId("window:viewport")).toBe(viewport);
    expect(harness.lifecycle.filter((entry) => entry.endsWith(" viewport"))).toEqual(["mount viewport"]);
  });

  it("saves each mode's layout under that mode, never another mode's windows", async () => {
    const { setMode, documentService, id, layouts } = await mountScene();
    setMode("landscape");
    setMode("design");
    act(() => layouts().captureLayoutForId(id));
    const layout = documentService.getDocument(id)!.layout as Record<string, { panels: Record<string, unknown> }>;
    expect(Object.keys(layout.design!.panels)).toContain("scene-outliner");
    expect(Object.keys(layout.design!.panels)).not.toContain("landscape-settings");
    expect(Object.keys(layout.landscape!.panels).sort()).toEqual(["landscape-outliner", "landscape-settings", "viewport"]);
  });

  it("keeps the Viewport mounted, hidden, through Script mode, which has a dock of its own", async () => {
    const { setMode, open, registered } = await mountScene();
    const viewport = screen.getByTestId("window:viewport");

    setMode("script");
    expect(open("graph")).toBe(true);
    expect(open("viewport")).toBe(false);
    expect(screen.getByTestId("window:viewport")).toBe(viewport);

    setMode("design");
    expect(open("scene-outliner")).toBe(true);
    expect(screen.queryByTestId("window:graph")).toBeNull();
    expect(registered).toHaveLength(2);
    expect(harness.lifecycle.filter((entry) => entry.endsWith(" viewport"))).toEqual(["mount viewport"]);
  });

  it("mounts no Viewport for a tab opened in Script mode until a Viewport mode is shown", async () => {
    const { setMode, open } = await mountScene("script");
    expect(open("graph")).toBe(true);
    expect(screen.queryByTestId("window:viewport")).toBeNull();

    setMode("foliage");
    expect(open("foliage-groups")).toBe(true);
    expect(harness.lifecycle.filter((entry) => entry.endsWith(" viewport"))).toEqual(["mount viewport"]);
  });

  it.each(["script", "landscape"] as const)("keeps every window's size through round trips between Design and %s", async (other) => {
    // jsdom lays nothing out: every element measures as the document area would.
    vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(1200);
    vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(800);
    vi.spyOn(HTMLElement.prototype, "offsetParent", "get").mockReturnValue(document.body);
    const { setMode, registered } = await mountScene();
    const sizes = () => Object.fromEntries(registered.at(-1)!.panels.map(({ id, group }) => [id, [Math.round(group.api.width), Math.round(group.api.height)]]));
    const design = sizes();
    setMode(other);
    const otherSizes = sizes();
    for (let trip = 0; trip < 5; trip++) {
      setMode("design");
      // Script has a dock of its own: the Design dock, the first one, is only hidden meanwhile.
      if (other === "landscape") expect(sizes()).toEqual(design);
      setMode(other);
      expect(sizes()).toEqual(otherSizes);
    }
    // The windows were laid out at their own widths, not squeezed to equal thirds.
    expect(design["scene-details"]![0]).toBeGreaterThan(design["scene-outliner"]![0]!);
  });
});
