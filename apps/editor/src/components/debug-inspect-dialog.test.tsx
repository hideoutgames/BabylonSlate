import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { DebugInspectSnapshot } from "@haptic/object-model";
import { dispatchPointerEvent } from "@haptic/editor-kit/test-support/pointer-events";
import { ConnectedDebugInspectDialog, DebugInspectDialog } from "./debug-inspect-dialog";
import { createInspectWorldStore } from "../lib/inspect-world-store";

const snapshot: DebugInspectSnapshot = {
  tickIndex: 4,
  nodes: [
    {
      id: "gi",
      kind: "gameInstance",
      label: "GameInstance",
      classId: "GameInstance",
      parentId: null,
      variables: { score: 1 },
    },
    {
      id: "hero",
      kind: "actor",
      label: "Hero",
      classId: "Actor",
      parentId: null,
      transform: {
        position: [1, 2, 3],
        rotation: [0, 0, 0, 1],
        scale: [1, 1, 1],
      },
      variables: {
        health: 10,
        alive: true,
        target: { guid: "a1", classId: "Actor" },
      },
      variableTypes: { health: "float", alive: "bool" },
    },
    {
      id: "mesh",
      kind: "component",
      label: "MeshComponent",
      classId: "MeshComponent",
      parentId: "hero",
      variables: { meshKind: "box" },
    },
  ],
};

function tapRow(id: string): void {
  const row = screen.getByTestId(`tree-row-${id}`);
  const tree = screen.getByTestId("debug-inspect-tree");
  act(() => {
    dispatchPointerEvent(row, "pointerdown", { clientX: 8, clientY: 8 });
    dispatchPointerEvent(tree, "pointerup", { clientX: 8, clientY: 8 });
  });
}

describe("DebugInspectDialog", () => {
  it("uses runtime ancestry for custom class icons in the live object tree", () => {
    const live: DebugInspectSnapshot = {
      tickIndex: 4,
      nodes: [
        { ...snapshot.nodes[0]!, classId: "MyGame", ancestry: ["MyGame", "GameInstance", "Object"] },
        { ...snapshot.nodes[1]!, classId: "Hero", ancestry: ["Hero", "Actor", "Object"] },
        {
          id: "health", kind: "component", label: "RegenHealth", classId: "RegenHealth",
          ancestry: ["RegenHealth", "Health", "ActorComponent", "Object"], parentId: "hero", variables: {},
        },
      ],
    };
    render(<DebugInspectDialog open onOpenChange={() => {}} snapshot={live} />);
    for (const [id, glyph] of [["gi", "server-cog"], ["hero", "file-box"], ["health", "file-cog"]]) {
      const icon = screen.getByTestId(`tree-row-${id}`).querySelector(`svg.lucide-${glyph}`);
      expect(icon?.getAttribute("stroke")).toBe("var(--asset-animation)");
    }
  });

  it("offers session actor destruction and camera possession only for valid selections", async () => {
    const execute = vi.fn().mockResolvedValue({ success: true, output: "ok" });
    const live = { ...snapshot, nodes: [...snapshot.nodes, {
      id: "camera", kind: "component" as const, label: "Camera", classId: "CameraComponent",
      parentId: "hero", variables: {},
    }] };
    render(<DebugInspectDialog open onOpenChange={() => {}} snapshot={live} onExecute={execute} />);
    tapRow("gi");
    expect(screen.queryByRole("button", { name: "Destroy Actor" })).toBeNull();
    tapRow("hero");
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Use Camera" })); });
    expect(execute).toHaveBeenLastCalledWith('possess "hero"');
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Destroy Actor" })); });
    expect(execute).toHaveBeenLastCalledWith('destroyactor "hero"');
    tapRow("mesh");
    expect(screen.queryByRole("button", { name: "Destroy Actor" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Use Camera" })).toBeNull();
  });

  it("shows a rejected runtime action without pretending the actor was removed", async () => {
    render(<DebugInspectDialog open onOpenChange={() => {}} snapshot={snapshot}
      onExecute={async () => ({ success: false, output: "Actor is no longer available" })} />);
    tapRow("hero");
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Destroy Actor" })); });
    expect(screen.getByRole("status").textContent).toContain("Actor is no longer available");
    expect(screen.getByTestId("tree-row-hero")).toBeTruthy();
  });
  afterEach(() => {
    cleanup();
  });

  it("keeps the game and the Play toolbar reachable: no backdrop, no outside dismissal, Escape and Close still close", () => {
    const onOpenChange = vi.fn();
    render(
      <>
        <button type="button" data-testid="stop">Stop</button>
        <DebugInspectDialog open onOpenChange={onOpenChange} snapshot={snapshot} />
      </>,
    );
    expect(document.querySelector('[data-slot="dialog-overlay"]')).toBeNull();
    const stop = screen.getByTestId("stop");
    fireEvent.pointerDown(stop);
    fireEvent.mouseDown(stop);
    fireEvent.pointerUp(stop);
    fireEvent.mouseUp(stop);
    fireEvent.click(stop);
    act(() => stop.focus());
    expect(onOpenChange).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByTestId("debug-inspect"), { key: "Escape" });
    expect(onOpenChange).toHaveBeenCalledWith(false, expect.anything());
    onOpenChange.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onOpenChange).toHaveBeenCalledWith(false, expect.anything());
  });

  it("filters the tree by name, class, or guid and keeps ancestors", () => {
    render(
      <DebugInspectDialog open onOpenChange={() => {}} snapshot={snapshot} />,
    );
    fireEvent.change(screen.getByTestId("debug-inspect-search"), {
      target: { value: "mesh" },
    });
    expect(screen.getByTestId("tree-row-hero")).toBeTruthy();
    expect(screen.getByTestId("tree-row-mesh")).toBeTruthy();
    expect(screen.queryByTestId("tree-row-gi")).toBeNull();
  });

  it("shows identity, transform, and disabled typed variable rows", () => {
    render(
      <DebugInspectDialog open onOpenChange={() => {}} snapshot={snapshot} />,
    );
    tapRow("hero");
    expect(screen.queryByTestId("debug-inspect-empty")).toBeNull();
    expect(screen.getByTestId("debug-inspect-details")).toBeTruthy();
    // Its name heads the values.
    expect(screen.getByRole("heading", { name: "Hero" })).toBeTruthy();
    expect((screen.getByTestId("property-class") as HTMLInputElement).value).toBe(
      "Actor",
    );
    expect((screen.getByTestId("property-guid") as HTMLInputElement).value).toBe(
      "hero",
    );
    expect((screen.getByTestId("property-class") as HTMLInputElement).disabled).toBe(
      true,
    );
    expect(screen.getByText("GUID")).toBeTruthy();
    expect(screen.queryByText("Guid")).toBeNull();

    const health = screen.getByTestId("property-health") as HTMLInputElement;
    expect(screen.getByTestId("debug-inspect-var-health")).toBeTruthy();
    expect(health.disabled).toBe(true);
    expect(health.value).toBe("10");

    const aliveRow = screen.getByTestId("debug-inspect-var-alive");
    expect(aliveRow.getAttribute("data-disabled")).toBe("true");
    const alive = screen.getByTestId("property-alive");
    expect(alive.getAttribute("aria-disabled")).toBe("true");
    expect(alive.getAttribute("data-checked")).not.toBeNull();
    const checked = alive.getAttribute("data-checked");
    fireEvent.click(alive);
    expect(alive.getAttribute("data-checked")).toBe(checked);

    const target = screen.getByTestId("debug-inspect-var-target");
    expect(target.textContent).toContain("Actor");
    expect(target.textContent).toContain("a1");
    expect(target.textContent).not.toContain("Actor(a1)");
    expect((screen.getByTestId("property-target") as HTMLButtonElement).disabled).toBe(
      true,
    );

    expect(
      (screen.getByTestId("property-position-x") as HTMLInputElement).value,
    ).toBe("1");
    expect(
      (screen.getByTestId("property-position-y") as HTMLInputElement).value,
    ).toBe("2");
    expect(
      (screen.getByTestId("property-position-z") as HTMLInputElement).value,
    ).toBe("3");
    // The live quaternion reads as three angles.
    expect(["x", "y", "z"].map((axis) => (screen.getByTestId(`property-rotation-${axis}`) as HTMLInputElement).value)).toEqual(["0°", "0°", "0°"]);
    expect(screen.queryByTestId("property-rotation-w")).toBeNull();
  });

  it("keeps the selection across snapshot updates and clears when the guid is gone", () => {
    const { rerender } = render(
      <DebugInspectDialog open onOpenChange={() => {}} snapshot={snapshot} />,
    );
    tapRow("hero");
    rerender(
      <DebugInspectDialog
        open
        onOpenChange={() => {}}
        snapshot={{
          tickIndex: 5,
          nodes: [
            {
              ...snapshot.nodes[1]!,
              variables: { health: 11 },
            },
          ],
        }}
      />,
    );
    expect(screen.getByTestId("debug-inspect-tick").getAttribute("data-tick")).toBe(
      "5",
    );
    const health = screen.getByTestId("property-health") as HTMLInputElement;
    expect(health.disabled).toBe(true);
    expect(health.value).toBe("11");

    rerender(
      <DebugInspectDialog
        open
        onOpenChange={() => {}}
        snapshot={{ tickIndex: 6, nodes: [] }}
      />,
    );
    expect(screen.getByTestId("debug-inspect-empty")).toBeTruthy();
    expect(screen.queryByTestId("debug-inspect-details")).toBeNull();
  });
});

describe("ConnectedDebugInspectDialog", () => {
  afterEach(() => {
    cleanup();
  });

  it("shows each snapshot the store publishes", () => {
    const store = createInspectWorldStore(snapshot);
    render(<ConnectedDebugInspectDialog open onOpenChange={() => {}} store={store} />);
    expect(screen.getByTestId("debug-inspect-tick").getAttribute("data-tick")).toBe("4");

    act(() => store.publish({ ...snapshot, tickIndex: 9 }));

    expect(screen.getByTestId("debug-inspect-tick").getAttribute("data-tick")).toBe("9");
  });

  it("keeps reporting the selection while closed, so a vanished actor is not still selected for the console", () => {
    const store = createInspectWorldStore(snapshot);
    const onSelectedIdChange = vi.fn();
    const dialog = (open: boolean) => (
      <ConnectedDebugInspectDialog
        open={open}
        onOpenChange={() => {}}
        store={store}
        onSelectedIdChange={onSelectedIdChange}
      />
    );
    const { rerender } = render(dialog(true));
    tapRow("hero");
    expect(onSelectedIdChange).toHaveBeenLastCalledWith("hero");

    rerender(dialog(false));
    act(() => store.publish({ tickIndex: 5, nodes: [snapshot.nodes[0]!] }));

    expect(onSelectedIdChange).toHaveBeenLastCalledWith(null);
  });

  it("builds the tree and details from the snapshot as it is when reopened", () => {
    const store = createInspectWorldStore(snapshot);
    const dialog = (open: boolean) => (
      <ConnectedDebugInspectDialog open={open} onOpenChange={() => {}} store={store} />
    );
    const { rerender } = render(dialog(true));
    tapRow("hero");
    expect(screen.getByTestId("debug-inspect-details")).toBeTruthy();

    rerender(dialog(false));
    act(() => store.publish({ tickIndex: 8, nodes: [] }));

    rerender(dialog(true));
    expect(screen.queryByTestId("tree-row-hero")).toBeNull();
    expect(screen.getByTestId("debug-inspect-empty")).toBeTruthy();
  });
});
