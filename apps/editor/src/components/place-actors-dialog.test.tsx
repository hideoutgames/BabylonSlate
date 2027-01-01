import { useState, type ComponentProps } from "react";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { resolveActorTypeVisual, setTouchUi } from "@haptic/editor-kit";
import { dispatchPointerEvent } from "@haptic/editor-kit/test-support/pointer-events";
import { EditorSessionStateProvider } from "../context/editor-session-state-context";
import { receiveActiveAppSettingsUpdate } from "../context/app-settings-context";
import * as placeActors from "../lib/place-actors";
import type { PlaceActorItem } from "../lib/place-actors";
import { PlaceActorsDialog } from "./place-actors-dialog";

const asset = (title: string, assetType: string, path: string): PlaceActorItem => ({
  id: `asset-${title}`,
  title,
  category: assetType === "Model" ? "Models" : "Project",
  kind: { type: "asset", name: title, guid: title, assetType, path },
});
const PROJECT = [
  asset("Hero", "Class", "assets/actors/Hero.class.hasset"),
  asset("Door", "Prefab", "assets/props/Door.prefab.hasset"),
  asset("Tree", "Model", "assets/props/Tree.model.hasset"),
];

type Props = Partial<ComponentProps<typeof PlaceActorsDialog>>;

/** The Outliner's part: it closes the dialog after placing, unless it stays open. */
function Harness(props: Props) {
  const [open, setOpen] = useState(true);
  return (
    <>
      <button type="button" data-testid="reopen" onClick={() => setOpen(true)}>Reopen</button>
      <PlaceActorsDialog
        projectItems={PROJECT}
        canDropAt={() => true}
        {...props}
        open={open}
        onOpenChange={setOpen}
        onPlace={(item, options) => {
          props.onPlace?.(item, options);
          if (!options.keepOpen) setOpen(false);
        }}
        onDrop={(item, clientX, clientY, options) => {
          props.onDrop?.(item, clientX, clientY, options);
          if (!options.keepOpen) setOpen(false);
        }}
      />
    </>
  );
}

const search = () => screen.getByTestId("place-actors-catalog-search") as HTMLInputElement;
const type = (value: string) => fireEvent.change(search(), { target: { value } });
const results = () => within(screen.getByRole("group", { name: "Search Results" })).getAllByRole("option")
  .map((row) => row.getAttribute("data-testid")!.replace("place-actors-item-", ""));
const headings = () => within(screen.getByTestId("place-actors-catalog-body")).getAllByRole("heading").map((heading) => heading.textContent);
/** The entry Enter would place. */
const active = () => screen.queryByRole("option", { selected: true })?.getAttribute("data-testid")?.replace("place-actors-item-", "");

/** False once it closes; it leaves the page a moment later. */
const dialogOpen = () => screen.queryByTestId("place-actors-catalog")?.hasAttribute("data-open") ?? false;

afterEach(() => {
  cleanup();
  setTouchUi(false);
});

describe("PlaceActorsDialog in a Scene", () => {
  it("renders no row on a hover, and only the rows a new choice changes", () => {
    // Called once per row render.
    const renders = vi.spyOn(placeActors, "visualForPlaceActor");
    onTestFinished(() => renders.mockRestore());
    render(<Harness />);
    type("light");
    const description = () => screen.getByTestId("place-actors-description").textContent;
    const before = description();
    renders.mockClear();
    fireEvent.pointerEnter(screen.getByTestId("place-actors-item-light-spot"), { pointerType: "mouse" });
    expect(description()).not.toBe(before);
    expect(renders).not.toHaveBeenCalled();
    fireEvent.keyDown(search(), { key: "ArrowDown" });
    expect(renders.mock.calls.map(([item]) => item.id)).toEqual(["light-point", "light-directional"]);
  });

  it("shows every built-in actor at once and places the one pressed", () => {
    const onPlace = vi.fn();
    render(<Harness onPlace={onPlace} />);
    expect(headings()).toEqual(["Basic", "Shapes", "Lights", "Environment", "2D", "Water", "Gameplay"]);
    expect(screen.getByTestId("place-actors-item-light-spot")).toBeTruthy();
    fireEvent.click(screen.getByTestId("place-actors-item-water-lake"));
    expect(onPlace).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: "water-lake" }), { keepOpen: false });
    expect(dialogOpen()).toBe(false);
  });

  it("places the best match on Enter, or the one the arrow keys choose, but not while composing", () => {
    const onPlace = vi.fn();
    render(<Harness onPlace={onPlace} />);
    type("light");
    expect(results().slice(0, 3)).toEqual(["light-point", "light-directional", "light-spot"]);
    expect(active()).toBe("light-point");
    expect(search().getAttribute("aria-activedescendant")).toBe(screen.getByTestId("place-actors-item-light-point").id);
    fireEvent.keyDown(search(), { key: "ArrowDown" });
    expect(active()).toBe("light-directional");
    fireEvent.keyDown(search(), { key: "Enter", isComposing: true });
    expect(onPlace).not.toHaveBeenCalled();
    fireEvent.keyDown(search(), { key: "Enter" });
    expect(onPlace).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: "light-directional" }), { keepOpen: false });
  });

  it("explains the highlighted entry, and nothing is highlighted until a key or a search asks", () => {
    render(<Harness />);
    expect(active()).toBeUndefined();
    fireEvent.keyDown(search(), { key: "Enter" });
    expect(screen.getByTestId("place-actors-catalog")).toBeTruthy();
    expect(screen.getByTestId("place-actors-description").textContent).toContain("drag into the viewport");
    fireEvent.keyDown(search(), { key: "ArrowDown" });
    expect(screen.getByTestId("place-actors-description").textContent).toBe("An actor without components, ready for your own");
    type("sun");
    expect(screen.getByTestId("place-actors-description").textContent).toBe("Parallel light over the whole scene, like the sun");
    type("zzz");
    expect(screen.getByText("No Matches")).toBeTruthy();
  });

  it("lists the project's assets by folder with thumbnails, one type at a time when asked", async () => {
    const original = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };
    URL.createObjectURL = vi.fn(() => "blob:thumbnail");
    URL.revokeObjectURL = vi.fn();
    onTestFinished(() => {
      URL.createObjectURL = original.create;
      URL.revokeObjectURL = original.revoke;
    });
    const loadThumbnail = vi.fn(async (guid: string) => (guid === "Tree" ? new Uint8Array([0x89, 0x50, 0x4e, 0x47]) : null));
    render(<Harness loadThumbnail={loadThumbnail} />);
    expect(loadThumbnail).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("place-actors-page-project"));
    expect(headings()).toEqual(["Content / actors", "Content / props"]);
    await waitFor(() => expect(screen.getByTestId("place-actors-item-asset-Tree").querySelector("img")?.getAttribute("src")).toBe("blob:thumbnail"));
    fireEvent.click(screen.getByTestId("place-actors-type-Prefab"));
    expect(screen.getAllByRole("option").map((row) => row.title)).toEqual(["Door"]);
  });

  it("shows the folder of each Class whose name another one has, which the search leaves alone", () => {
    const classAsset = (guid: string, name: string, path: string) => ({ path, header: { guid, name, type: "Class", parentClass: "Actor" } });
    render(<Harness projectItems={placeActors.projectPlaceActors([
      classAsset("a", "Enemy", "assets/Enemy.class.hasset"), classAsset("b", "Enemy", "assets/forest/Enemy_2.class.hasset"), classAsset("c", "Hero", "assets/forest/Hero.class.hasset"),
    ])} />);
    fireEvent.click(screen.getByTestId("place-actors-page-project"));
    expect(screen.getAllByRole("option").map((row) => [row.textContent, row.title])).toEqual([
      ["Enemy (Content)", "Enemy (Content)"], ["Enemy (Content/forest)", "Enemy (Content/forest)"], ["Hero", "Hero"],
    ]);
    type("enemy");
    expect(results()).toEqual(["asset-a", "asset-b"]);
  });

  it("reopens on the page and type it was left on, with an empty search, for the project session", () => {
    render(<EditorSessionStateProvider><Harness /></EditorSessionStateProvider>);
    fireEvent.click(screen.getByTestId("place-actors-page-project"));
    fireEvent.click(screen.getByTestId("place-actors-type-Class"));
    type("sphere");
    fireEvent.keyDown(search(), { key: "Enter" });
    fireEvent.click(screen.getByTestId("reopen"));
    expect(search().value).toBe("");
    expect(screen.getAllByRole("option").map((row) => row.title)).toEqual(["Hero"]);
  });

  it("keeps the list still while Keep Open places several, and moves them to Recently Used on the next open", () => {
    onTestFinished(() => receiveActiveAppSettingsUpdate({ sceneRecentPlaceActors: [] }));
    const onPlace = vi.fn((item: PlaceActorItem) => receiveActiveAppSettingsUpdate({ sceneRecentPlaceActors: [item.id] }));
    render(<Harness onPlace={onPlace} />);
    fireEvent.click(screen.getByTestId("place-actors-keep-open"));
    fireEvent.click(screen.getByTestId("place-actors-item-shape-box"));
    fireEvent.click(screen.getByTestId("place-actors-item-shape-sphere"));
    expect(onPlace).toHaveBeenCalledTimes(2);
    expect(screen.queryByTestId("place-actors-section-recent")).toBeNull();
    fireEvent.pointerDown(document.body);
    fireEvent.click(screen.getByTestId("reopen"));
    expect(headings()[0]).toBe("Recently Used");
    expect(screen.getByTestId("place-actors-recent-shape-sphere")).toBeTruthy();
  });

  it("says what belongs on the Project page while the project has nothing to place", () => {
    render(<Harness projectItems={[]} />);
    fireEvent.click(screen.getByTestId("place-actors-page-project"));
    expect(screen.getByText("Nothing to Place Yet")).toBeTruthy();
    expect(screen.queryByTestId("place-actors-types")).toBeNull();
  });
});

describe("dragging an entry out of PlaceActorsDialog", () => {
  const drag = (to: { x: number; y: number }, pointerType: "mouse" | "touch" = "mouse") => {
    const entry = screen.getByTestId("place-actors-item-shape-box");
    act(() => {
      dispatchPointerEvent(entry, "pointerdown", { clientX: 100, clientY: 100, pointerId: 1, pointerType, button: 0 });
      dispatchPointerEvent(document.body, "pointermove", { clientX: (100 + to.x) / 2, clientY: (100 + to.y) / 2, pointerId: 1, pointerType });
      dispatchPointerEvent(document.body, "pointermove", { clientX: to.x, clientY: to.y, pointerId: 1, pointerType });
    });
  };
  /** Lets go, with the click a browser sends right after: a drag must not also place the entry it started on. */
  const release = (at: { x: number; y: number }, pointerType: "mouse" | "touch" = "mouse") => {
    const entry = screen.getByTestId("place-actors-item-shape-box");
    act(() => {
      dispatchPointerEvent(document.body, "pointerup", { clientX: at.x, clientY: at.y, pointerId: 1, pointerType });
      fireEvent.click(entry);
    });
  };

  it.each(["mouse", "touch"] as const)("steps aside for a %s drag and places the entry where it is dropped", (pointerType) => {
    const onDrop = vi.fn();
    const onPlace = vi.fn();
    render(<Harness onDrop={onDrop} onPlace={onPlace} />);
    const to = { x: 140, y: 400 };
    drag(to, pointerType);
    expect(screen.getByTestId("place-actors-catalog").className).toContain("opacity-0");
    expect(screen.getByTestId("place-actors-drop-hint").textContent).toContain("Box");
    release(to, pointerType);
    expect(onDrop).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: "shape-box" }), 140, 400, { keepOpen: false });
    expect(onPlace).not.toHaveBeenCalled();
    expect(dialogOpen()).toBe(false);
  });

  it("comes back with nothing placed after a drop elsewhere or a short wobble", () => {
    const onDrop = vi.fn();
    const onPlace = vi.fn();
    render(<Harness onDrop={onDrop} onPlace={onPlace} canDropAt={(x) => x < 1000} />);
    drag({ x: 1200, y: 300 });
    expect(screen.getByTestId("place-actors-drop-hint").getAttribute("data-allowed")).toBe("false");
    release({ x: 1200, y: 300 });
    drag({ x: 110, y: 120 });
    expect(screen.queryByTestId("place-actors-drop-hint")).toBeNull();
    release({ x: 110, y: 120 });
    expect(onDrop).not.toHaveBeenCalled();
    expect(onPlace).not.toHaveBeenCalled();
    expect(screen.getByTestId("place-actors-catalog").className).not.toContain("opacity-0");
  });
});

describe("PlaceActorsDialog in a Scene Layer", () => {
  it("opens on every 2D element by group, with the other actors and the project on their own pages", () => {
    render(<Harness overlay />);
    expect(headings()).toEqual(["Common", "Layout", "Form Controls", "Input", "Clip and Repeat", "Helpers"]);
    expect(screen.getAllByTestId("place-actors-item-2d-button")).toHaveLength(1);
    expect(screen.queryByTestId("place-actors-item-shape-box")).toBeNull();
    fireEvent.click(screen.getByTestId("place-actors-page-actors"));
    expect(headings()).toEqual(["Basic", "Shapes", "2D", "Gameplay"]);
    expect(screen.queryByTestId("place-actors-item-mirror")).toBeNull();
    expect(screen.queryByTestId("place-actors-item-camera")).toBeNull();
    type("text");
    expect(results().slice(0, 3)).toEqual(["2d-text", "2d-texture", "2d-text-input"]);
  });

  it("lists what was last placed on a layer first, dropping what no longer exists", () => {
    receiveActiveAppSettingsUpdate({ sceneLayerRecentPlaceActors: ["2d-slider", "gone", "asset-Hero"], sceneRecentPlaceActors: ["shape-box"] });
    onTestFinished(() => receiveActiveAppSettingsUpdate({ sceneLayerRecentPlaceActors: [], sceneRecentPlaceActors: [] }));
    render(<Harness overlay />);
    expect(within(screen.getByTestId("place-actors-section-recent")).getAllByRole("option").map((row) => row.title)).toEqual(["2D Slider", "Hero"]);
  });

  it("names the container its entries go into, and can place on the layer instead", () => {
    const onClear = vi.fn();
    render(<Harness overlay target={{ name: "Menu", visual: resolveActorTypeVisual({ classId: "Actor" }), onClear }} />);
    expect(screen.getByRole("dialog", { name: "Place in Menu" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Place on the Layer Instead" }));
    expect(onClear).toHaveBeenCalledOnce();
  });
});

it("types into the search at once, except where the on-screen keyboard would cover the list", async () => {
  render(<Harness />);
  await waitFor(() => expect(document.activeElement).toBe(search()));
  cleanup();
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("coarse"), addEventListener() {}, removeEventListener() {} }));
  onTestFinished(() => { vi.unstubAllGlobals(); });
  setTouchUi(true);
  render(<Harness />);
  await waitFor(() => expect(screen.getByTestId("place-actors-catalog").contains(document.activeElement)).toBe(true));
  expect(document.activeElement).not.toBe(search());
});
