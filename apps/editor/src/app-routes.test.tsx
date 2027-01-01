import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { TooltipProvider } from "@haptic/ui/components/tooltip";
import { AppRoutes } from "./app-routes";

const documentState = vi.hoisted(() => ({
  route: "home" as "home" | "editor",
  needsReconnect: false,
  reconnectProject: vi.fn(async () => {}),
}));

// Project I/O and the GPU editor are the two external sides of this route boundary.
vi.mock("./context/document-context", async () => (await import("./testing/document-context-mock")).documentContextMock(() => ({
  route: documentState.route,
  listedProjects: [],
  homepageReady: true,
  templates: [],
  needsReconnect: documentState.needsReconnect,
  createEmptyProject: async () => {},
  createFromTemplate: async () => {},
  openProject: async () => {},
  openListedProject: async () => {},
  updateListedProject: async () => {},
  removeListedProject: async () => {},
  reconnectProject: documentState.reconnectProject,
  refreshTemplates: async () => {},
})));
vi.mock("./routes/editor-route", () => ({
  default: () => <main aria-label="Editor Workspace" />,
}));
vi.mock("./components/settings-modal", () => ({ SettingsModal: () => null }));

// The Homepage is a lazy route: its first import transforms the whole project browser, which can outlast a
// `findBy` wait. Load it before any test renders, so each test waits only for React to resolve the cached module.
beforeAll(async () => {
  await import("./routes/home-route");
});

beforeEach(() => {
  vi.stubGlobal("__HAPTIC_BUILD_LABEL__", "0.0.1 Development build");
  vi.stubGlobal("matchMedia", (media: string) => ({
    matches: false,
    media,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  Object.defineProperty(document, "fonts", {
    configurable: true,
    value: { ready: Promise.resolve() },
  });
  Object.defineProperty(HTMLImageElement.prototype, "decode", {
    configurable: true,
    value: () => Promise.resolve(),
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  cleanup();
  documentState.route = "home";
  documentState.needsReconnect = false;
  documentState.reconnectProject.mockReset();
  vi.unstubAllEnvs();
});

describe("application route lifetime", () => {
  it("keeps the Project Browser's actions locked until the one under way has finished", async () => {
    vi.stubEnv("VITE_CLERK_PUBLISHABLE_KEY", "");
    documentState.needsReconnect = true;
    let finish!: () => void;
    documentState.reconnectProject.mockImplementation(() => new Promise<void>((resolve) => { finish = resolve; }));
    render(
      <TooltipProvider>
        <AppRoutes />
      </TooltipProvider>,
    );
    const reconnect = await screen.findByRole("button", { name: "Reconnect" });
    await waitFor(() => expect(document.querySelector(".haptic-loading")).toBeNull(), { timeout: 5000 });
    const locked = () => [screen.getByTestId("create-project"), reconnect].map((button) => (button as HTMLButtonElement).disabled);
    expect(locked()).toEqual([false, false]);
    fireEvent.click(reconnect);
    await waitFor(() => expect(documentState.reconnectProject).toHaveBeenCalledOnce());
    // Let a route that drops the action's Promise unlock them.
    await act(async () => {});
    expect(locked()).toEqual([true, true]);
    await act(async () => finish());
    await waitFor(() => expect(locked()).toEqual([false, false]));
  });

  it("removes the project browser and its open profile when entering the editor, and starts fresh on return", async () => {
    vi.stubEnv("VITE_CLERK_PUBLISHABLE_KEY", "");
    const ui = () => (
      <TooltipProvider>
        <AppRoutes />
      </TooltipProvider>
    );
    const view = render(ui());
    expect(await screen.findByTestId("create-project")).toBeTruthy();
    await waitFor(
      () => expect(document.querySelector(".haptic-loading")).toBeNull(),
      { timeout: 5000 },
    );
    fireEvent.click(screen.getByTestId("homepage-account"));
    expect(await screen.findByRole("menu")).toBeTruthy();
    documentState.route = "editor";
    view.rerender(ui());
    expect(
      await screen.findByRole("main", { name: "Editor Workspace" }),
    ).toBeTruthy();
    await waitFor(() => {
      expect(screen.queryByTestId("homepage")).toBeNull();
      expect(screen.queryByRole("menu")).toBeNull();
      expect(document.querySelector("[data-haptic-home-styles]")).toBeNull();
    });
    documentState.route = "home";
    view.rerender(ui());
    expect(await screen.findByTestId("create-project")).toBeTruthy();
    expect(screen.queryByRole("menu")).toBeNull();
  });
});
