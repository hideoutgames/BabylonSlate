import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createCommandRegistry } from "@haptic/debugger";
import type { DebugInspectNode } from "@haptic/object-model";
import { createInspectWorldStore } from "../lib/inspect-world-store";
import * as playConsole from "../lib/play-console";
import { PlayDebugConsole } from "./play-debug-console";

function actor(id: string, label: string): DebugInspectNode {
  return { id, kind: "actor", label, classId: "Actor", parentId: null, variables: {} };
}

describe("PlayDebugConsole", () => {
  afterEach(() => {
    cleanup();
  });

  const commands = createCommandRegistry().list();
  function renderConsole(store = createInspectWorldStore()) {
    render(
      <PlayDebugConsole
        open
        onOpenChange={() => {}}
        commands={commands}
        onExecute={() => ({ success: true, output: "" })}
        inspectStore={store}
        scenes={[{ guid: "scene-1", scene: { name: "North" } }]}
      />,
    );
    return store;
  }

  it("completes actor names from the live inspect snapshot as actors appear and leave", () => {
    const store = renderConsole();
    fireEvent.change(screen.getByTestId("debug-console-input"), { target: { value: "inspect " } });
    expect(screen.queryByTestId("debug-console-suggest-Hero")).toBeNull();

    act(() => store.publish({ tickIndex: 1, nodes: [actor("hero-guid", "Hero")] }));
    expect(screen.getByTestId("debug-console-suggest-Hero")).toBeTruthy();
    expect(screen.getByTestId("debug-console-suggest-hero-guid")).toBeTruthy();

    act(() => store.publish({ tickIndex: 2, nodes: [] }));
    expect(screen.queryByTestId("debug-console-suggest-Hero")).toBeNull();
  });

  it("builds no completion list while closed, and completes the current actors once open", () => {
    const build = vi.spyOn(playConsole, "playConsoleCompletionContext");
    onTestFinished(() => build.mockRestore());
    const store = createInspectWorldStore();
    const console = (open: boolean) => (
      <PlayDebugConsole open={open} onOpenChange={() => {}} commands={commands} inspectStore={store}
        onExecute={() => ({ success: true, output: "" })} />
    );
    const view = render(console(false));
    act(() => store.publish({ tickIndex: 1, nodes: [actor("hero-guid", "Hero")] }));
    act(() => store.publish({ tickIndex: 2, nodes: [actor("villain-guid", "Villain")] }));
    expect(build).not.toHaveBeenCalled();
    view.rerender(console(true));
    fireEvent.change(screen.getByTestId("debug-console-input"), { target: { value: "inspect " } });
    expect(screen.getByTestId("debug-console-suggest-Villain")).toBeTruthy();
    expect(screen.queryByTestId("debug-console-suggest-Hero")).toBeNull();
  });

  it("still completes the Scene names it is given", () => {
    renderConsole();
    fireEvent.change(screen.getByTestId("debug-console-input"), { target: { value: "changescene " } });
    expect(screen.getByTestId("debug-console-suggest-North")).toBeTruthy();
  });
});
